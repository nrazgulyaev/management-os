"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { checkins } from "@/lib/db/schema/guest-stays";
import { bookings } from "@/lib/db/schema/bookings";
import { getStayByToken } from "@/features/guest-stays/services";
import { canAccessStayWithoutVerification } from "@/features/guest-stays/verification";
import { hashStayToken } from "@/features/guest-stays/token";
import { rateLimitStayTokenAccess } from "@/features/guest-stays/rate-limit";
import { assertTransition, canSubmit, type CheckinStatus } from "./state-machine";
import { emitCheckinEvent } from "./events";
import { getKeyState } from "./door-key";
import { arrivalClock } from "./key-gate";
import { baliDate } from "@/lib/stay-dates";
import { recordAuditEvent } from "@/features/audit/services";
import { recordChosenArrival } from "@/features/stay-times/store";
import { guestIdReadinessForBookings } from "@/lib/identity-docs/core";

export type CheckinSubmitResult = { ok: true } | { ok: false; error: string };

const submitSchema = z.object({
  token: z.string().min(16),
  guestCount: z.coerce.number().int().min(1, "At least one guest.").max(30),
  /** "HH:MM" in Bali; left out when the guest does not know yet. */
  eta: z.string().trim().refine((v) => arrivalClock(v) !== null, "Choose a time.").optional(),
  passportUploaded: z.boolean().optional(),
});

/**
 * Guest submits the online check-in (FC-GUEST-STAY-PORTAL §online-check-in).
 * Resolves the booking from the stay token (verified, rate-limited), upserts
 * the `checkins` row to `submitted`, and emits `checkin.submitted` so the Front
 * office arrivals board shows it awaiting review. Sending again later changes
 * only the party and the arrival time, until the guest is in the villa.
 */
export async function submitStayCheckinAction(input: {
  token: string;
  guestCount: number;
  eta?: string;
  passportUploaded?: boolean;
}): Promise<CheckinSubmitResult> {
  const parsed = submitSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid check-in." };
  }
  // `passportUploaded` from the client is ignored: it is derived server-side
  // from the identity documents actually on file (one per adult).
  const { token, guestCount, eta } = parsed.data;

  const opened = await openStay(token);
  if (!opened.ok) return opened;
  const { db, stay } = opened;
  const bookingId = stay.bookingId;
  const readiness = (
    await guestIdReadinessForBookings(db, stay.organizationId, [bookingId])
  )[bookingId];
  const passportUploaded = Boolean(readiness && readiness.uploaded >= readiness.required);

  const [existing] = await db
    .select({ id: checkins.id, status: checkins.status })
    .from(checkins)
    .where(eq(checkins.bookingId, bookingId))
    .limit(1);

  const from = (existing?.status ?? "not_started") as CheckinStatus;
  // Already sent: only the answers change, the review state stays.
  if (existing && (from === "submitted" || from === "approved" || from === "code_issued")) {
    if (stay.status !== "confirmed") return { ok: false, error: "This can no longer be changed here. Please write to the concierge." };
    await db.update(checkins).set({ guestCount, eta: eta ?? null, updatedAt: new Date() }).where(eq(checkins.id, existing.id));
    if (eta) await recordChosenArrival(stay.organizationId, bookingId, stay.checkIn, eta);
    revalidatePath("/dashboard/front-office/arrivals");
    return { ok: true };
  }
  if (!canSubmit(from)) return { ok: false, error: `Can't submit a ${from} check-in.` };
  assertTransition(from, "submitted");

  const now = new Date();
  let checkinId: string;
  if (existing) {
    await db
      .update(checkins)
      .set({
        status: "submitted",
        guestCount,
        eta: eta ?? null,
        passportUploaded,
        submittedAt: now,
        updatedAt: now,
      })
      .where(eq(checkins.id, existing.id));
    checkinId = existing.id;
  } else {
    const [row] = await db
      .insert(checkins)
      .values({
        bookingId,
        status: "submitted",
        guestCount,
        eta: eta ?? null,
        passportUploaded,
        submittedAt: now,
      })
      .returning({ id: checkins.id });
    checkinId = row.id;
  }

  if (eta) await recordChosenArrival(stay.organizationId, bookingId, stay.checkIn, eta);
  await emitCheckinEvent({
    verb: "submitted",
    checkinId,
    bookingId,
    payload: { guestCount, eta: eta ?? null },
  });
  return { ok: true };
}

/** The booking behind a verified stay link; the same checks for every guest action. */
async function openStay(token: string) {
  const hdrs = await headers();
  const ip = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const rl = await rateLimitStayTokenAccess({ tokenPrefix: token.slice(0, 8), ip });
  if (!rl.allowed) return { ok: false as const, error: "Too many attempts. Try again shortly." };
  const resolved = await getStayByToken(token);
  if (!resolved.ok) return { ok: false as const, error: "Stay not found." };
  const access = await canAccessStayWithoutVerification({ tokenHash: hashStayToken(token) });
  if (!access.allowed) return { ok: false as const, error: "Please verify your identity first." };
  const db = getDb();
  if (!db) return { ok: false as const, error: "Service unavailable." };
  return { ok: true as const, db, stay: resolved.stay };
}

/** "I am in the villa": the guest checked in without the desk, so the booking follows. */
export async function confirmStayArrivalAction(token: string): Promise<CheckinSubmitResult> {
  if (typeof token !== "string" || token.length < 16) return { ok: false, error: "Stay not found." };
  const opened = await openStay(token);
  if (!opened.ok) return opened;
  const { db, stay } = opened;
  if (stay.status === "checked_in") return { ok: true };
  const today = baliDate();
  if (stay.status !== "confirmed" || today < stay.checkIn || today >= stay.checkOut || !(await getKeyState(stay.organizationId, stay.bookingId)).open) {
    return { ok: false, error: "This is not possible yet. Please write to the concierge." };
  }
  await db
    .update(bookings)
    .set({ status: "checked_in" })
    .where(and(eq(bookings.id, stay.bookingId), eq(bookings.organizationId, stay.organizationId), eq(bookings.status, "confirmed")));
  await recordAuditEvent({
    actorUserId: null,
    organizationId: stay.organizationId,
    action: "booking.status.update",
    entityType: "booking",
    entityId: stay.bookingId,
    before: { status: "confirmed" },
    after: { status: "checked_in" },
    metadata: { channel: "guest_stay" },
  });
  for (const path of ["/dashboard/bookings", "/dashboard/front-office", "/dashboard/front-office/arrivals"]) revalidatePath(path);
  return { ok: true };
}
