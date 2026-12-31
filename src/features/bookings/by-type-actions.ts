"use server";

import { dbErrorText, isUniqueViolation } from "@/lib/db/errors";
import { MAX_BOOKING_AMOUNT } from "@/features/bookings/schema";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runBookingAutomationForBooking } from "@/features/booking-automation/services";
import { z } from "zod";
import { differenceInCalendarDays } from "date-fns";
import { getDb } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema/bookings";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { canManageEntity } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { askPlatformsNow } from "@/features/integrations/calendar-sync/fresh";
import { withVillaLock } from "@/features/availability/occupancy";
import { afterMoves, bestVilla, getSalesType, placeInType, typeVillaIds } from "@/features/sales-types/calendar";
import { listAvailableVillaTypes, type AvailableVillaType } from "./type-availability";
import type { ActionResult } from "@/features/projects/actions";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Client-callable: villa types with a free unit for the window. */
export async function getAvailableVillaTypesAction(
  checkIn: string,
  checkOut: string,
): Promise<AvailableVillaType[]> {
  if (!(await canManageEntity("booking"))) return [];
  if (!ISO.test(checkIn) || !ISO.test(checkOut)) return [];
  if (new Date(checkOut) <= new Date(checkIn)) return [];
  return listAvailableVillaTypes(checkIn, checkOut);
}

const schema = z.object({
  assetTypeId: z.string().uuid("Choose a pool"),
  checkIn: z.string().date(),
  checkOut: z.string().date(),
  guestName: z.string().max(160).optional().or(z.literal("")),
  channelId: z.string().uuid().optional().or(z.literal("")),
  currency: z.string().length(3).toUpperCase().default("USD"),
  grossAmount: z.coerce.number().min(0).max(MAX_BOOKING_AMOUNT),
  adults: z.coerce.number().int().min(0).max(40).optional(),
  children: z.coerce.number().int().min(0).max(20).optional(),
});

/**
 * Create a booking by TYPE: the villa is the one where the stay fits tightest
 * between its neighbours. A sales type may also move later bookings to make room.
 * Everything is checked and written under the lock of all villas in question.
 */
export async function createBookingByTypeAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await canManageEntity("booking"))) {
    return { ok: false, error: "Not authorised." };
  }
  const parsed = schema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const d = parsed.data;
  const nights = differenceInCalendarDays(new Date(d.checkOut), new Date(d.checkIn));
  if (nights <= 0) return { ok: false, error: "Check-out must be after check-in." };

  // Re-resolve free villas of that type NOW (don't trust a stale client list).
  const types = await listAvailableVillaTypes(d.checkIn, d.checkOut);
  const t = types.find((x) => x.assetTypeId === d.assetTypeId);
  if (!t || (t.freeVillaIds.length === 0 && !t.fitsAfterMoves)) {
    const msg = "No villa there is free for the whole stay. Choose other dates or another pool.";
    return { ok: false, error: msg, fieldErrors: { assetTypeId: [msg] } };
  }

  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const code = `BK-${Date.now().toString(36).toUpperCase().slice(-6)}`;

  const salesType = await getSalesType(db, organizationId, d.assetTypeId);
  const villaIds = salesType ? await typeVillaIds(db, salesType) : t.freeVillaIds;
  const stay = { from: d.checkIn, to: d.checkOut };

  let id: string;
  let villaId: string;
  let moved: string[];
  try {
    await askPlatformsNow(villaIds);
    const saved = await withVillaLock(villaIds, async (tx) => {
      const best = salesType ? null : await bestVilla(tx, villaIds, stay);
      const placed = salesType
        ? await placeInType(tx, salesType, { ...stay, lockedVillaIds: villaIds, actorUserId: me?.id ?? null })
        : best && { villaId: best, movedBookingIds: [] };
      if (!placed) return null;
      const { villaId } = placed;
      const [row] = await tx
      .insert(bookings)
      .values({
        organizationId,
        villaId,
        salesTypeId: salesType?.id ?? null,
        channelId: d.channelId && d.channelId !== "" ? d.channelId : null,
        bookingCode: code,
        status: "confirmed",
        checkIn: d.checkIn,
        checkOut: d.checkOut,
        nights,
        adults: d.adults ?? null,
        children: d.children ?? null,
        currency: d.currency,
        grossAmount: String(d.grossAmount),
        cleaningFeeAmount: "0",
        channelFeeAmount: "0",
        paymentFeeAmount: "0",
        netExpectedAmount: String(d.grossAmount),
        notes: d.guestName && d.guestName !== "" ? d.guestName : null,
      })
      .returning({ id: bookings.id });
      return { id: row.id, ...placed };
    });
    if (!saved) return { ok: false, error: "The last free villa was just taken. Choose other dates or another pool." };
    ({ id, villaId, movedBookingIds: moved } = saved);
  } catch (err) {
    const msg = dbErrorText(err);
    return {
      ok: false,
      error: isUniqueViolation(err) ? "Booking code collided — try again." : msg,
    };
  }

  await afterMoves(moved);
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "booking.create",
    entityType: "booking",
    entityId: id,
    after: {
      villaId,
      ...(salesType ? { salesTypeId: salesType.id, movedBookingIds: moved } : { assetTypeId: d.assetTypeId }),
      autoAssigned: true,
      nights,
      checkIn: d.checkIn,
      checkOut: d.checkOut,
    },
  });

  revalidatePath("/dashboard/bookings");
  // Booked as confirmed → same automation as calendar/direct bookings.
  try {
    await runBookingAutomationForBooking(id);
  } catch (e) {
    console.warn("[bookings] booking automation failed", e);
  }
  redirect(`/dashboard/bookings/${id}`);
}
