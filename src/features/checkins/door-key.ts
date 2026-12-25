import "server-only";

import { and, desc, eq, isNull } from "drizzle-orm";
import type { requireDb } from "@/lib/db/client";
import { getDb } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema/bookings";
import { checkins } from "@/lib/db/schema/guest-stays";
import { villaReadinessStates } from "@/lib/db/schema/availability";
import { createOrGetStubSmartLockCode } from "@/features/guest-stays/smart-lock-stub";
import { baliDate } from "@/lib/stay-dates";
import { emitCheckinEvent } from "./events";
import { keyState, type KeyState } from "./key-gate";
import { assertTransition, type CheckinStatus } from "./state-machine";

type Db = ReturnType<typeof requireDb>;

/** The villa's current readiness; null when nobody tracks it. The villa must come from an org-scoped read. */
export async function currentReadiness(db: Db, villaId: string): Promise<string | null> {
  const [row] = await db
    .select({ status: villaReadinessStates.readinessStatus })
    .from(villaReadinessStates)
    .where(and(eq(villaReadinessStates.villaId, villaId), isNull(villaReadinessStates.effectiveTo)))
    .orderBy(desc(villaReadinessStates.effectiveFrom))
    .limit(1);
  return row?.status ?? null;
}

/** May the guest of this booking see the door code now? The booking must come from a resolved stay token. */
export async function getKeyState(organizationId: string, bookingId: string): Promise<KeyState> {
  const db = getDb();
  if (!db) return { open: false, why: "not_submitted" };
  const [row] = await db
    .select({
      villaId: bookings.villaId,
      bookingStatus: bookings.status,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      status: checkins.status,
    })
    .from(bookings)
    .leftJoin(checkins, eq(checkins.bookingId, bookings.id))
    .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, organizationId)))
    .limit(1);
  if (!row) return { open: false, why: "ended" };
  return keyState({
    status: (row.status ?? "not_started") as CheckinStatus,
    bookingStatus: row.bookingStatus,
    checkIn: String(row.checkIn),
    checkOut: String(row.checkOut),
    today: baliDate(),
    readiness: await currentReadiness(db, row.villaId),
  });
}

/**
 * Issues the one door code of a booking, the same for the desk and the guest
 * cabinet, and moves the check-in to `code_issued` through every legal step.
 * The caller has already checked permissions. A booking of another company gets no code.
 */
export async function issueDoorKey(db: Db, organizationId: string, bookingId: string, actorUserId: string | null): Promise<string | null> {
  const [found] = await db
    .select({ status: checkins.status })
    .from(bookings)
    .leftJoin(checkins, eq(checkins.bookingId, bookings.id))
    .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, organizationId)))
    .limit(1);
  if (!found) return null;
  const lock = await createOrGetStubSmartLockCode(bookingId, actorUserId);
  const from = (found.status ?? "not_started") as CheckinStatus;
  if (from === "code_issued") return lock?.codeDisplay ?? null;

  const atDesk = from === "not_started" || from === "in_progress";
  const path: CheckinStatus[] = [...(atDesk ? (["submitted"] as const) : []), ...(from === "approved" ? [] : (["approved"] as const)), "code_issued"];
  let step: CheckinStatus = from;
  for (const to of path) {
    assertTransition(step, to);
    step = to;
  }

  const now = new Date();
  const patch = {
    status: "code_issued",
    ...(atDesk ? { submittedAt: now } : {}),
    approvedAt: now,
    codeIssuedAt: now,
    approvedBy: actorUserId,
    updatedAt: now,
  };
  const [row] = await db
    .insert(checkins)
    .values({ bookingId, ...patch })
    .onConflictDoUpdate({ target: checkins.bookingId, set: patch })
    .returning({ id: checkins.id });
  await emitCheckinEvent({ verb: "approved", checkinId: row!.id, bookingId, actorUserId });
  await emitCheckinEvent({ verb: "code_issued", checkinId: row!.id, bookingId, actorUserId });
  return lock?.codeDisplay ?? null;
}
