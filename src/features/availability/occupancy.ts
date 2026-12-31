import "server-only";

import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { getDb, type DB } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema/bookings";
import { directBookingHolds } from "@/lib/db/schema/direct-booking";
import { villaCalendarBlocks } from "@/lib/db/schema/availability";
import { channelConnections, channelReservations } from "@/lib/db/schema/channel-manager";
import { ownerStayRequests } from "@/lib/db/schema/owner-stays";
import { orgTurnoverPolicy } from "@/lib/db/schema/operations";
import { projects, villas } from "@/lib/db/schema/projects";
import { sendSoon } from "@/lib/channel-manager/delivery/send-soon";
import {
  addDaysIso,
  findOccupancyConflicts,
  turnoverBufferNights,
  type OccupancyFacts,
  type OccupancyOptions,
  type OccupiedRange,
} from "./villa-availability";

/**
 * Loads what `villa-availability.ts` needs, and the lock that makes "check, then
 * write" safe.
 *
 * TENANCY: rows are read by villa, not by company, on purpose: whatever takes the
 * villa's nights counts. The caller must already have proved that the villa
 * belongs to its company; only occupied dates and ids come back from here.
 */

/** The database or an open transaction. */
export type DbExecutor = Pick<DB, "select" | "insert" | "update" | "delete" | "execute">;

const DEFAULT_TURNOVER: OccupancyFacts["turnover"] = {
  checkoutTime: "11:00",
  checkinTime: "14:00",
  minTurnoverMinutes: 180,
};

const emptyFacts = (turnover: OccupancyFacts["turnover"]) => ({
  bookings: [] as Array<OccupancyFacts["bookings"][number]>,
  holds: [] as Array<OccupancyFacts["holds"][number]>,
  blocks: [] as Array<OccupancyFacts["blocks"][number]>,
  ownerStays: [] as Array<OccupancyFacts["ownerStays"][number]>,
  channelConflicts: [] as Array<NonNullable<OccupancyFacts["channelConflicts"]>[number]>,
  closedDates: [] as Array<OccupancyFacts["closedDates"][number]>,
  turnover,
});

/** Facts for each villa that can matter for nights [from, to). */
export async function loadOccupancyFacts(
  executor: DbExecutor,
  villaIds: string[],
  from: string,
  to: string,
): Promise<Map<string, ReturnType<typeof emptyFacts>>> {
  const out = new Map<string, ReturnType<typeof emptyFacts>>();
  if (villaIds.length === 0) return out;

  const policies = await executor
    .select({
      villaId: villas.id,
      checkoutTime: orgTurnoverPolicy.defaultCheckoutTime,
      checkinTime: orgTurnoverPolicy.defaultCheckinTime,
      minTurnoverMinutes: orgTurnoverPolicy.minTurnoverMinutes,
    })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .leftJoin(orgTurnoverPolicy, eq(orgTurnoverPolicy.organizationId, projects.organizationId))
    .where(inArray(villas.id, villaIds));
  let buffer = 0;
  for (const p of policies) {
    const turnover = {
      checkoutTime: p.checkoutTime ?? DEFAULT_TURNOVER.checkoutTime,
      checkinTime: p.checkinTime ?? DEFAULT_TURNOVER.checkinTime,
      minTurnoverMinutes: p.minTurnoverMinutes ?? DEFAULT_TURNOVER.minTurnoverMinutes,
    };
    out.set(p.villaId, emptyFacts(turnover));
    buffer = Math.max(buffer, turnoverBufferNights(turnover));
  }

  // Neighbouring stays matter too when cleaning needs an empty night.
  const lo = addDaysIso(from, -buffer);
  const hi = addDaysIso(to, buffer);
  const [bookingRows, holdRows, blockRows, stayRows, conflictRows] = await Promise.all([
    executor
      .select({
        villaId: bookings.villaId,
        id: bookings.id,
        checkIn: bookings.checkIn,
        checkOut: bookings.checkOut,
        status: bookings.status,
      })
      .from(bookings)
      .where(and(inArray(bookings.villaId, villaIds), lt(bookings.checkIn, hi), gt(bookings.checkOut, lo))),
    executor
      .select({
        villaId: directBookingHolds.villaId,
        id: directBookingHolds.id,
        checkIn: directBookingHolds.checkIn,
        checkOut: directBookingHolds.checkOut,
        status: directBookingHolds.status,
        expiresAt: directBookingHolds.expiresAt,
      })
      .from(directBookingHolds)
      .where(
        and(
          inArray(directBookingHolds.villaId, villaIds),
          eq(directBookingHolds.status, "active"),
          lt(directBookingHolds.checkIn, hi),
          gt(directBookingHolds.checkOut, lo),
        ),
      ),
    executor
      .select({
        villaId: villaCalendarBlocks.villaId,
        id: villaCalendarBlocks.id,
        blockType: villaCalendarBlocks.blockType,
        status: villaCalendarBlocks.status,
        startsAt: villaCalendarBlocks.startsAt,
        endsAt: villaCalendarBlocks.endsAt,
        sourceType: villaCalendarBlocks.sourceType,
        sourceId: villaCalendarBlocks.sourceId,
      })
      .from(villaCalendarBlocks)
      .where(
        and(
          inArray(villaCalendarBlocks.villaId, villaIds),
          eq(villaCalendarBlocks.status, "active"),
          // A day of slack: blocks carry a time, nights are Bali dates.
          lt(villaCalendarBlocks.startsAt, new Date(`${addDaysIso(hi, 1)}T00:00:00Z`)),
          gt(villaCalendarBlocks.endsAt, new Date(`${addDaysIso(lo, -1)}T00:00:00Z`)),
        ),
      ),
    executor
      .select({
        villaId: ownerStayRequests.villaId,
        id: ownerStayRequests.id,
        requestedStart: ownerStayRequests.requestedStart,
        requestedEnd: ownerStayRequests.requestedEnd,
        status: ownerStayRequests.status,
      })
      .from(ownerStayRequests)
      .where(
        and(
          inArray(ownerStayRequests.villaId, villaIds),
          inArray(ownerStayRequests.status, ["approved", "completed"]),
          lt(ownerStayRequests.requestedStart, hi),
          gt(ownerStayRequests.requestedEnd, lo),
        ),
      ),
    executor
      .select({
        villaId: channelConnections.villaId,
        id: channelReservations.id,
        checkIn: channelReservations.checkIn,
        checkOut: channelReservations.checkOut,
      })
      .from(channelReservations)
      .innerJoin(channelConnections, eq(channelConnections.id, channelReservations.channelConnectionId))
      .where(
        and(
          inArray(channelConnections.villaId, villaIds),
          eq(channelReservations.conflictPending, true),
          lt(channelReservations.checkIn, hi),
          gt(channelReservations.checkOut, lo),
        ),
      ),
  ]);
  for (const r of bookingRows) out.get(r.villaId)?.bookings.push(r);
  for (const r of holdRows) out.get(r.villaId)?.holds.push(r);
  for (const r of blockRows) out.get(r.villaId)?.blocks.push(r);
  for (const r of stayRows) out.get(r.villaId)?.ownerStays.push(r);
  for (const r of conflictRows) out.get(r.villaId!)?.channelConflicts.push(r);
  return out;
}

/** What stands in the way of a stay on [from, to). Empty = free. */
export async function findVillaConflicts(
  executor: DbExecutor,
  input: { villaId: string; from: string; to: string; exclude?: OccupancyOptions["exclude"] },
): Promise<OccupiedRange[]> {
  const facts = (await loadOccupancyFacts(executor, [input.villaId], input.from, input.to)).get(input.villaId);
  // Never call an unknown villa free.
  if (!facts) throw new Error("Villa not found");
  return findOccupancyConflicts(facts, input.from, input.to, { now: new Date(), exclude: input.exclude });
}

/** Of these villas, the ones with nothing on [from, to). */
export async function freeVillaIds(
  executor: DbExecutor,
  villaIds: string[],
  from: string,
  to: string,
): Promise<Set<string>> {
  const now = new Date();
  const facts = await loadOccupancyFacts(executor, villaIds, from, to);
  return new Set(
    [...facts].filter(([, f]) => findOccupancyConflicts(f, from, to, { now }).length === 0).map(([id]) => id),
  );
}

/**
 * Run `fn` while no one else can take nights of these villas. Everything that
 * checks nights and then writes them belongs inside, using `tx` for every query:
 * a query on the pool from inside would wait for a connection that the waiting
 * callers hold. Throw to roll back.
 */
export async function withVillaLock<T>(
  villaIds: string | string[],
  fn: (tx: DbExecutor) => Promise<T>,
): Promise<T> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured.");
  // One order for everybody, so two moves between the same villas cannot deadlock.
  const ids = [...new Set([villaIds].flat())].sort();
  const done = await db.transaction(async (tx) => {
    for (const id of ids) await lockNights(tx, id);
    return fn(tx);
  });
  sendSoon(ids);
  return done;
}

/** For a transaction that is already open. Prefer `withVillaLock`. */
export async function lockNights(tx: DbExecutor, villaId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"villa-nights:" + villaId}, 0))`);
}

export type UnavailableReason =
  | "booking_conflict"
  | "hold_conflict"
  | "block_conflict"
  | "channel_conflict"
  | "turnover_conflict";

export function unavailableReason(conflict: OccupiedRange): UnavailableReason {
  if (conflict.reason === "turnover") return "turnover_conflict";
  if (conflict.source === "booking") return "booking_conflict";
  if (conflict.source === "hold") return "hold_conflict";
  if (conflict.source === "channel_conflict") return "channel_conflict";
  return "block_conflict";
}

export function unavailableMessage(reason: UnavailableReason | "available"): string {
  switch (reason) {
    case "booking_conflict":
      return "This villa is already booked for one or more of those nights.";
    case "hold_conflict":
      return "Those nights are on hold for this villa. Release the hold first.";
    case "channel_conflict":
      return "A channel booking is waiting for a decision on those nights. Resolve it in Channels first.";
    case "turnover_conflict":
      return "There is no time to clean the villa between those stays. Check the turnover policy.";
    default:
      return "This villa is blocked for those nights (owner stay, maintenance or out of order).";
  }
}
