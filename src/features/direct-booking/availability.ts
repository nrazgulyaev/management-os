import "server-only";

import { and, eq, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { villaCalendarBlocks } from "@/lib/db/schema/availability";
import {
  directBookingHolds,
  type DirectBookingHold,
} from "@/lib/db/schema/direct-booking";
import { villas, projects } from "@/lib/db/schema/projects";
import {
  findVillaConflicts,
  unavailableReason,
  type DbExecutor,
  type UnavailableReason,
} from "@/features/availability/occupancy";

/**
 * Direct-booking availability helpers — bridge between the hold layer
 * and the canonical `villa_calendar_blocks` primitive.
 *
 * Source-of-truth pattern:
 *   `villa_calendar_blocks.block_type = 'internal_hold'`
 *   `villa_calendar_blocks.source_type = 'direct_booking_hold'`
 *   `villa_calendar_blocks.source_id   = direct_booking_holds.id`
 */

export interface AvailabilityCheck {
  available: boolean;
  reason: "available" | UnavailableReason;
}

/**
 * Are the nights `[checkIn, checkOut)` of a villa free? Bookings, live holds,
 * owner stays, blocks and the turnover policy, see `availability/occupancy.ts`.
 * To write after checking, call this inside `withVillaLock` and pass its `tx`.
 */
export async function assertHoldDatesStillAvailable(
  villaId: string,
  checkIn: string,
  checkOut: string,
  excludeHoldId?: string,
  /** The booking being moved must not conflict with itself. */
  excludeBookingId?: string,
  executor: DbExecutor | null = getDb(),
): Promise<AvailabilityCheck> {
  if (!executor) return { available: true, reason: "available" };
  const [conflict] = await findVillaConflicts(executor, {
    villaId,
    from: checkIn,
    to: checkOut,
    exclude: { holdId: excludeHoldId, bookingId: excludeBookingId },
  });
  return conflict
    ? { available: false, reason: unavailableReason(conflict) }
    : { available: true, reason: "available" };
}

/**
 * Insert (or refresh) an `internal_hold` calendar block for this hold
 * row. Idempotent: looks for an existing block by `(source_type,
 * source_id)` and updates it instead of creating a duplicate.
 */
export async function createInternalHoldBlockForDirectHold(
  holdId: string,
  actorAppUserId: string | null = null,
): Promise<{ blockId: string | null }> {
  const db = getDb();
  if (!db) return { blockId: null };
  const [hold] = await db
    .select()
    .from(directBookingHolds)
    .where(eq(directBookingHolds.id, holdId))
    .limit(1);
  if (!hold) return { blockId: null };
  const [villa] = await db
    .select({
      projectId: villas.projectId,
      organizationId: projects.organizationId,
    })
    .from(villas)
    .leftJoin(projects, eq(projects.id, villas.projectId))
    .where(eq(villas.id, hold.villaId))
    .limit(1);
  const startsAt = new Date(`${hold.checkIn}T00:00:00.000Z`);
  const endsAt = new Date(`${hold.checkOut}T00:00:00.000Z`);
  const [existing] = await db
    .select()
    .from(villaCalendarBlocks)
    .where(
      and(
        eq(villaCalendarBlocks.sourceType, "direct_booking_hold"),
        eq(villaCalendarBlocks.sourceId, hold.id),
      ),
    )
    .limit(1);
  if (existing) {
    await db
      .update(villaCalendarBlocks)
      .set({
        startsAt,
        endsAt,
        status: "active",
        title: "Direct booking hold",
        description: hold.holdCode,
        updatedAt: new Date(),
      })
      .where(eq(villaCalendarBlocks.id, existing.id));
    return { blockId: existing.id };
  }
  const [inserted] = await db
    .insert(villaCalendarBlocks)
    .values({
      organizationId: villa?.organizationId ?? null,
      villaId: hold.villaId,
      projectId: villa?.projectId ?? null,
      blockType: "internal_hold",
      sourceType: "direct_booking_hold",
      sourceId: hold.id,
      startsAt,
      endsAt,
      title: "Direct booking hold",
      description: hold.holdCode,
      status: "active",
      ownerVisible: false,
      guestVisible: false,
      createdBy: actorAppUserId,
    })
    .returning({ id: villaCalendarBlocks.id });
  return { blockId: inserted?.id ?? null };
}

/**
 * Mark the hold's calendar block as cancelled (the table knows no "released") so
 * the availability merger no longer counts it. We DO NOT hard-delete
 * the row — it stays for audit.
 */
export async function releaseInternalHoldBlockForDirectHold(
  holdId: string,
): Promise<{ released: boolean }> {
  const db = getDb();
  if (!db) return { released: false };
  const result = await db
    .update(villaCalendarBlocks)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(
      and(
        eq(villaCalendarBlocks.sourceType, "direct_booking_hold"),
        eq(villaCalendarBlocks.sourceId, holdId),
        ne(villaCalendarBlocks.status, "cancelled"),
      ),
    )
    .returning({ id: villaCalendarBlocks.id });
  return { released: result.length > 0 };
}

/**
 * Pure-ish helper: keep the calendar block in sync with the hold's
 * current status. Active → active block; otherwise → released.
 */
export async function syncHoldStatusToCalendarBlock(
  holdId: string,
): Promise<void> {
  const db = getDb();
  if (!db) return;
  const [hold] = await db
    .select()
    .from(directBookingHolds)
    .where(eq(directBookingHolds.id, holdId))
    .limit(1);
  if (!hold) return;
  if (hold.status === "active" || hold.status === "converted") {
    // Keep block active for active holds; converted holds keep the
    // block until the booking creates its own `guest_booking` block.
    await createInternalHoldBlockForDirectHold(holdId);
    return;
  }
  await releaseInternalHoldBlockForDirectHold(holdId);
}

/** Pure helper: extract villa id and dates from a hold row. */
export function holdWindow(hold: DirectBookingHold): {
  startsAt: Date;
  endsAt: Date;
} {
  return {
    startsAt: new Date(`${hold.checkIn}T00:00:00.000Z`),
    endsAt: new Date(`${hold.checkOut}T00:00:00.000Z`),
  };
}
