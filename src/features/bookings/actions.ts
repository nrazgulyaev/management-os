"use server";

import { dbErrorText, isUniqueViolation } from "@/lib/db/errors";
import { revalidatePath } from "next/cache";
import { runBookingAutomationForBooking } from "@/features/booking-automation/services";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { differenceInCalendarDays } from "date-fns";
import { getDb } from "@/lib/db/client";
import { guestInOrg, villaInOrg } from "@/lib/tenancy/ownership";
import { resyncBookingCalendarBlock } from "@/features/availability/services";
import { bookings } from "@/lib/db/schema/bookings";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { canManageEntity } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { refreshCleaningPlan } from "@/features/operations/cleaning-plan";
import { bookingStatusEnum, createBookingSchema } from "./schema";
import { assertHoldDatesStillAvailable } from "@/features/direct-booking/availability";
import { askPlatformsNow } from "@/features/integrations/calendar-sync/fresh";
import { sendSoon } from "@/lib/channel-manager/delivery/send-soon";
import { unavailableMessage, withVillaLock } from "@/features/availability/occupancy";
import { followVilla } from "@/features/sales-types/calendar";
import type { ActionResult } from "@/features/projects/actions";

const idSchema = z.string().uuid();

// -----------------------------------------------------------------------------
// Booking status state machine (E2E-HARDENING). A direct call to
// setBookingStatusAction would otherwise accept any valid enum value, letting a
// booking jump from e.g. `cancelled`/`no_show`/`inquiry` straight to
// `checked_out`. This map keeps the lifecycle honest. Mirrors the
// PAYOUT_LINE_TRANSITIONS pattern in src/features/finance/actions.ts.
//
// NOTE: this is a sensible default — the operator can refine it (e.g. allow
// re-opening a cancelled inquiry) without touching the guard logic.
const BOOKING_TRANSITIONS: Record<string, readonly string[]> = {
  inquiry: ["tentative", "confirmed", "cancelled"],
  tentative: ["confirmed", "cancelled", "no_show"],
  confirmed: ["checked_in", "cancelled", "no_show"],
  checked_in: ["checked_out"],
  checked_out: [], // terminal
  cancelled: [], // terminal
  no_show: [], // terminal
};

function isAllowedTransition(
  table: Record<string, readonly string[]>,
  from: string,
  to: string,
): boolean {
  if (from === to) return true; // idempotent re-apply is a no-op, not an attack
  return (table[from] ?? []).includes(to);
}

/** Statuses that mean "the guest is coming" — automation (cleaning tasks) runs. */
const AUTOMATION_STATUSES = new Set(["confirmed", "checked_in"]);

async function runAutomationSafely(bookingId: string): Promise<void> {
  try {
    await runBookingAutomationForBooking(bookingId);
  } catch (e) {
    console.warn("[bookings] booking automation failed", e);
  }
}

export async function createBookingAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await canManageEntity("booking"))) {
    return { ok: false, error: "Not authorised." };
  }
  const parsed = createBookingSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Look at the fields marked in red.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  const d = parsed.data;
  const nights = differenceInCalendarDays(new Date(d.checkOut), new Date(d.checkIn));
  if (nights <= 0) return { ok: false, error: "Check-out must be after check-in." };

  // TENANCY — the villa id comes from the form; without this a caller could
  // book another tenant's villa (and the overlap check below would leak/block
  // that tenant's calendar).
  if (!(await villaInOrg(db, d.villaId, await requireOrgId()))) {
    return { ok: false, error: "Villa not found.", fieldErrors: { villaId: ["Villa not found."] } };
  }

  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  if (!(await guestInOrg(db, d.guestId, organizationId))) {
    return { ok: false, error: "Guest not found." };
  }
  const netExpected =
    d.grossAmount + d.cleaningFeeAmount - d.channelFeeAmount - d.paymentFeeAmount;

  // A villa can't hold two stays on the same nights. Checked and written under
  // one lock, so two people pressing Save together cannot both succeed.
  // Cancelled and no-show bookings take no nights.
  const occupies = d.status !== "cancelled" && d.status !== "no_show";
  let id: string;
  try {
    if (occupies) await askPlatformsNow(d.villaId);
    const saved = await withVillaLock(d.villaId, async (tx) => {
      if (occupies) {
        const avail = await assertHoldDatesStillAvailable(
          d.villaId, d.checkIn, d.checkOut, undefined, undefined, tx,
        );
        if (!avail.available) return { refused: unavailableMessage(avail.reason) };
      }
      const [row] = await tx
      .insert(bookings)
      .values({
        organizationId,
        villaId: d.villaId,
        channelId: d.channelId && d.channelId !== "" ? d.channelId : null,
        guestId: d.guestId && d.guestId !== "" ? d.guestId : null,
        bookingCode: d.bookingCode,
        sourceReference: d.sourceReference && d.sourceReference !== "" ? d.sourceReference : null,
        status: d.status,
        checkIn: d.checkIn,
        checkOut: d.checkOut,
        nights,
        adults: d.adults ?? null,
        children: d.children ?? null,
        currency: d.currency,
        grossAmount: String(d.grossAmount),
        cleaningFeeAmount: String(d.cleaningFeeAmount),
        channelFeeAmount: String(d.channelFeeAmount),
        paymentFeeAmount: String(d.paymentFeeAmount),
        netExpectedAmount: String(netExpected),
        notes: d.notes && d.notes !== "" ? d.notes : null,
      })
      .returning({ id: bookings.id });
      return { id: row.id };
    });
    if ("refused" in saved) {
      const msg = saved.refused!;
      return { ok: false, error: msg, fieldErrors: { checkIn: [msg], villaId: [msg] } };
    }
    id = saved.id;
  } catch (err) {
    const msg = dbErrorText(err);
    return {
      ok: false,
      error: isUniqueViolation(err) ? "Booking code already in use." : msg,
    };
  }

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "booking.create",
    entityType: "booking",
    entityId: id,
    after: { ...d, nights, netExpected },
  });

  // Same automation as calendar/direct bookings (checkout cleaning, arrival
  // inspection). Idempotent per (rule, booking); best-effort.
  if (AUTOMATION_STATUSES.has(d.status)) await runAutomationSafely(id);

  revalidatePath("/dashboard/bookings");
  redirect(`/dashboard/bookings/${id}`);
}

export async function updateBookingAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await canManageEntity("booking"))) {
    return { ok: false, error: "Not authorised." };
  }
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return { ok: false, error: "Missing booking id." };

  const parsed = createBookingSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Look at the fields marked in red.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  const d = parsed.data;
  const nights = differenceInCalendarDays(new Date(d.checkOut), new Date(d.checkIn));
  if (nights <= 0) return { ok: false, error: "Check-out must be after check-in." };

  // TENANCY — the villa id comes from the form; without this a caller could
  // book another tenant's villa (and the overlap check below would leak/block
  // that tenant's calendar).
  if (!(await villaInOrg(db, d.villaId, await requireOrgId()))) {
    return { ok: false, error: "Villa not found.", fieldErrors: { villaId: ["Villa not found."] } };
  }

  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const [before] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, id.data), eq(bookings.organizationId, organizationId)))
    .limit(1);
  if (!before) return { ok: false, error: "Booking not found." };
  if (!(await guestInOrg(db, d.guestId, organizationId))) {
    return { ok: false, error: "Guest not found." };
  }

  // Moving a stay, or bringing a cancelled one back, must not double-book. An
  // edit that leaves the nights alone is not re-checked, so records that already
  // overlap (imports) can still be corrected.
  const occupies = d.status !== "cancelled" && d.status !== "no_show";
  const moved =
    d.villaId !== before.villaId ||
    d.checkIn !== before.checkIn ||
    d.checkOut !== before.checkOut ||
    before.status === "cancelled" ||
    before.status === "no_show";
  const netExpected =
    d.grossAmount + d.cleaningFeeAmount - d.channelFeeAmount - d.paymentFeeAmount;

  try {
    if (occupies && moved) await askPlatformsNow(d.villaId);
    const refused = await withVillaLock([d.villaId, before.villaId], async (tx) => {
      if (occupies && moved) {
        const avail = await assertHoldDatesStillAvailable(
          d.villaId, d.checkIn, d.checkOut, undefined, id.data, tx,
        );
        if (!avail.available) return unavailableMessage(avail.reason);
      }
      await tx
        .update(bookings)
        .set({
          villaId: d.villaId,
          // Sold as a type: from now on the villa is this person's choice.
          ...(before.salesTypeId && d.villaId !== before.villaId ? { villaPinnedAt: new Date() } : {}),
          channelId: d.channelId && d.channelId !== "" ? d.channelId : null,
          guestId: d.guestId && d.guestId !== "" ? d.guestId : null,
          bookingCode: d.bookingCode,
          sourceReference: d.sourceReference && d.sourceReference !== "" ? d.sourceReference : null,
          status: d.status,
          checkIn: d.checkIn,
          checkOut: d.checkOut,
          nights,
          adults: d.adults ?? null,
          children: d.children ?? null,
          currency: d.currency,
          grossAmount: String(d.grossAmount),
          cleaningFeeAmount: String(d.cleaningFeeAmount),
          channelFeeAmount: String(d.channelFeeAmount),
          paymentFeeAmount: String(d.paymentFeeAmount),
          netExpectedAmount: String(netExpected),
          notes: d.notes && d.notes !== "" ? d.notes : null,
        })
        .where(and(eq(bookings.id, id.data), eq(bookings.organizationId, organizationId)));
      if (d.villaId !== before.villaId) await followVilla(tx, organizationId, id.data, d.villaId);
      return null;
    });
    if (refused) return { ok: false, error: refused, fieldErrors: { checkIn: [refused] } };
  } catch (err) {
    return {
      ok: false,
      error: isUniqueViolation(err) ? "Booking code already in use." : dbErrorText(err),
    };
  }
  await resyncBookingCalendarBlock(id.data);

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "booking.update",
    entityType: "booking",
    entityId: id.data,
    before: {
      ...before,
      createdAt: before.createdAt.toISOString(),
      updatedAt: before.updatedAt.toISOString(),
    },
    after: { ...d, nights, netExpected },
  });

  revalidatePath("/dashboard/bookings");
  revalidatePath(`/dashboard/bookings/${id.data}`);
  redirect(`/dashboard/bookings/${id.data}`);
}

const statusUpdateSchema = z.object({
  id: z.string().uuid(),
  status: bookingStatusEnum,
});

export async function setBookingStatusAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await canManageEntity("booking"))) return { ok: false, error: "Not authorised." };
  const parsed = statusUpdateSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Invalid status." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const [before] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, parsed.data.id), eq(bookings.organizationId, organizationId)))
    .limit(1);
  if (!before) return { ok: false, error: "Booking not found." };
  // State-machine guard: refuse illegal lifecycle jumps (e.g. cancelled →
  // checked_out). Mirrors setPayoutLineStatusAction's guard in finance.
  if (!isAllowedTransition(BOOKING_TRANSITIONS, before.status, parsed.data.status)) {
    return {
      ok: false,
      error: `Cannot move a booking from "${before.status}" to "${parsed.data.status}".`,
    };
  }
  await db
    .update(bookings)
    .set({ status: parsed.data.status })
    .where(and(eq(bookings.id, parsed.data.id), eq(bookings.organizationId, organizationId)));
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "booking.status.update",
    entityType: "booking",
    entityId: parsed.data.id,
    before: { status: before.status },
    after: { status: parsed.data.status },
  });
  sendSoon([before.villaId]);
  await resyncBookingCalendarBlock(parsed.data.id);
  if (AUTOMATION_STATUSES.has(parsed.data.status) && !AUTOMATION_STATUSES.has(before.status)) {
    await runAutomationSafely(parsed.data.id);
  }
  await refreshCleaningPlan(organizationId);
  revalidatePath("/dashboard/bookings");
  revalidatePath(`/dashboard/bookings/${parsed.data.id}`);
  // A desk check-in/out also moves the Front office boards.
  revalidatePath("/dashboard/front-office");
  revalidatePath("/dashboard/front-office/arrivals");
  return { ok: true };
}
