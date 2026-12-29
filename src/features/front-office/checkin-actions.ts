"use server";

/**
 * Check-in at the desk, one screen. The guest gets the same door code that the
 * guest cabinet shows; the booking becomes checked in; everything is audited.
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, requireDb } from "@/lib/db/client";
import { bookingCheckinFlow } from "@/lib/db/schema/checkin-flow";
import { bookings } from "@/lib/db/schema/bookings";
import { guestIdDocuments } from "@/lib/db/schema/guest-stays";
import { canManageEntity } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { recordAuditEvent } from "@/features/audit/services";
import { setBookingStatusAction } from "@/features/bookings/actions";
import { currentReadiness, issueDoorKey } from "@/features/checkins/door-key";
import { adultsWithoutId } from "@/features/checkins/key-gate";
import { readinessBlocksCheckin } from "@/features/checkins/readiness";
import { baliDate } from "@/lib/stay-dates";
import { completeIdentityUploadCore, listIdentityDocs, requestIdentityUploadCore, syncGuestPassportFlag } from "@/lib/identity-docs/core";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export async function completeCheckinAction(input: {
  bookingId: string;
  /** The receptionist lets the guest in although a passport is missing. */
  withoutIds?: boolean;
}): Promise<Result> {
  if (!(await canManageEntity("booking"))) return { ok: false, error: "Not authorised." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const bookingId = z.string().uuid().safeParse(input.bookingId);
  if (!bookingId.success) return { ok: false, error: "Booking not found." };
  const id = bookingId.data;
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();

  const [b] = await db
    .select({ status: bookings.status, villaId: bookings.villaId, checkIn: bookings.checkIn, adults: bookings.adults })
    .from(bookings)
    .where(and(eq(bookings.id, id), eq(bookings.organizationId, organizationId)))
    .limit(1);
  if (!b) return { ok: false, error: "Booking not found." };
  const here = b.status === "checked_in";
  if (!here && b.status !== "confirmed") return { ok: false, error: "Confirm the booking first." };
  if (!here && baliDate() < String(b.checkIn)) return { ok: false, error: "This guest arrives on a later day." };
  if (!here && readinessBlocksCheckin(await currentReadiness(db, b.villaId))) {
    return { ok: false, error: "The villa is not ready yet." };
  }

  const [docs, [scan]] = await Promise.all([
    listIdentityDocs(db, organizationId, "guest", id),
    db.select({ id: guestIdDocuments.id }).from(guestIdDocuments).where(eq(guestIdDocuments.bookingId, id)).limit(1),
  ]);
  const slots = docs.filter((d) => d.effectiveStatus === "submitted" || d.effectiveStatus === "verified").map((d) => d.slot);
  const missing = adultsWithoutId(b.adults ?? 1, slots, Boolean(scan));
  if (missing.length > 0 && !input.withoutIds) return { ok: false, error: "A passport is missing. Add it or tick “Check in without it”." };

  // The booking first: if it cannot move, no code is issued.
  if (!here) {
    const form = new FormData();
    form.set("id", id);
    form.set("status", "checked_in");
    const moved = await setBookingStatusAction(null, form);
    if (!moved.ok) return { ok: false, error: moved.error ?? "Could not check the guest in." };
  }
  const doorCode = await issueDoorKey(db, organizationId, id, me?.id ?? null);

  const now = new Date();
  const row = {
    currentStep: "handover" as const,
    stepsJson: { missingIds: missing },
    doorCode,
    completedAt: now,
    completedBy: me?.id ?? null,
    updatedAt: now,
  };
  await db
    .insert(bookingCheckinFlow)
    .values({ organizationId, bookingId: id, ...row })
    .onConflictDoUpdate({ target: bookingCheckinFlow.bookingId, set: row });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "front_office.checkin.complete",
    entityType: "booking",
    entityId: id,
    after: { doorCodeIssued: Boolean(doorCode), adultsWithoutId: missing.length },
  });
  refresh(id);
  return { ok: true };
}

const uploadSchema = z.object({
  bookingId: z.string().uuid(),
  slot: z.number().int().min(0).max(29),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().positive(),
  meta: z.object({
    docType: z.string().max(30),
    country: z.string().max(2).nullish(),
    expiryDate: z.string().max(10).nullish(),
    documentNumber: z.string().max(40).nullish(),
  }),
});

/** The receptionist adds a passport for one adult. Same private storage and rules as the guest's own upload. */
export async function requestDeskIdUploadAction(input: z.input<typeof uploadSchema>): Promise<Result<{ signedUrl: string; path: string }>> {
  if (!(await canManageEntity("booking"))) return { ok: false, error: "Not authorised." };
  const p = uploadSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid upload." };
  const { bookingId, ...rest } = p.data;
  return requestIdentityUploadCore(requireDb(), { organizationId: await requireOrgId(), subjectType: "guest", subjectId: bookingId, ...rest });
}

const completeSchema = uploadSchema.extend({ path: z.string().min(1).max(500), fileName: z.string().min(1).max(255) });

export async function completeDeskIdUploadAction(input: z.input<typeof completeSchema>): Promise<Result<{ id: string }>> {
  if (!(await canManageEntity("booking"))) return { ok: false, error: "Not authorised." };
  const p = completeSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid upload." };
  const { bookingId, ...rest } = p.data;
  const db = requireDb();
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const h = await headers();
  const res = await completeIdentityUploadCore(db, {
    organizationId,
    subjectType: "guest",
    subjectId: bookingId,
    ...rest,
    uploadedBy: me?.id ?? null,
    initialStatus: "submitted",
    actor: { userId: me?.id ?? null, channel: "staff", ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: h.get("user-agent") },
  });
  if (!res.ok) return res;
  await syncGuestPassportFlag(db, organizationId, bookingId);
  refresh(bookingId);
  return res;
}

function refresh(bookingId: string) {
  revalidatePath("/dashboard/front-office");
  revalidatePath("/dashboard/front-office/arrivals");
  revalidatePath(`/dashboard/front-office/checkin/${bookingId}`);
}
