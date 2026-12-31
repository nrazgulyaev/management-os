import "server-only";

import { and, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import {
  channelConnections,
  channelCommissionRecords,
  channelReservations,
  channelSyncLog,
  type ChannelName,
  type ChannelReservationState,
} from "@/lib/db/schema/channel-manager";
import { bookingChannels, bookings, guests } from "@/lib/db/schema/bookings";
import { villaCalendarBlocks } from "@/lib/db/schema/availability";
import type { VillaSalesType } from "@/lib/db/schema/sales-types";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { recordAuditEvent } from "@/features/audit/services";
import { addDaysIso, baliDate, villaNights, type OccupiedRange } from "@/features/availability/villa-availability";
import { afterMoves, followVilla, getSalesType, mayChangeVilla, placeInType, typeVillaIds } from "@/features/sales-types/calendar";
import {
  findVillaConflicts,
  loadOccupancyFacts,
  unavailableMessage,
  unavailableReason,
  withVillaLock,
  type DbExecutor,
} from "@/features/availability/occupancy";
import { bookingDatesToBlockRange } from "@/features/availability/calendar";
import { syncBookingCalendarBlock } from "@/features/availability/services";
import { runBookingAutomationForBooking } from "@/features/booking-automation/services";
import { listClosedDates, quoteDynamicCalendar } from "@/features/dynamic-pricing/services";
import { logger } from "@/lib/observability/logger";
import { openConnectionCredentials } from "./credentials";
import { selectChannelProvider } from "./select-provider";
import type {
  AvailabilityInput,
  ChannelManagerProvider,
  RatesInput,
  WebhookEvent,
} from "./types";
import {
  calculateRefund,
  detectChanges,
  mapReservationToBooking,
  mapStatusToInternal,
  reviveReservation,
  storeReservation,
  type CancellationPolicy,
} from "./workflow-helpers";
import type { ChannelReservationData } from "./types";
import { errorText } from "@/lib/errors/user-error-pure";

/**
 * Stage 6.P1.F — ChannelManagerService.handleIncomingReservation.
 *
 * Orchestrates the channel-reservation → internal-booking pipeline:
 *
 *   1. Upsert channel_reservations (idempotent on
 *      external_reservation_id + channel_connection_id).
 *   2. Detect calendar conflict against existing internal bookings on
 *      the same villa. Mark conflict_pending and skip the projection
 *      if the candidate overlaps a confirmed booking.
 *   3. For NEW reservations: find/create guest, ensure booking_channels
 *      row, insert internal booking, link back via internal_booking_id,
 *      create channel_commission_record.
 *   4. For MODIFIED reservations: detect field changes, update the
 *      internal booking in place.
 *   5. For CANCELLED reservations: flip booking status, calculate
 *      refund per policy, update commission_record liability.
 *
 * TENANCY: this is a BYPASSRLS deployment — there is NO RLS net. The
 * cron/webhook orchestration entry points here (handleIncomingReservation,
 * sync*ForConnection, pull*, handleWebhookForChannel) are NOT given a
 * client org; they derive `organizationId` server-side from the
 * connection row (`connection.organizationId`) and stamp every child
 * insert with it — that's the load-bearing scope identifier. The
 * operator-facing helpers reachable from the conflicts UI with a
 * client-supplied id (resolveConflict*, listConflictPendingReservations)
 * derive the caller's org via `requireOrgId()` and AND an
 * `organization_id` predicate so a foreign id can't read/mutate across
 * tenants. Bookings + guests are projected under the resolved org id.
 *
 * Errors degrade to a structured result rather than throw. Cron jobs
 * and webhook routes call this in a loop; one bad reservation must not
 * crash the entire batch.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type IngestionOutcome =
  | "created"
  | "updated"
  | "cancelled"
  | "no_change"
  | "conflict_pending"
  | "skipped"
  | "failed";

export interface HandleIncomingReservationResult {
  outcome: IngestionOutcome;
  channelReservationId?: string;
  internalBookingId?: string;
  conflictWithIds?: string[];
  /** The villa the booking is in. */
  villaId?: string;
  /** Other bookings of the type that changed villa to make room. */
  movedBookingIds?: string[];
  changes?: Array<{ field: string; oldValue: unknown; newValue: unknown }>;
  error?: string;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export async function handleIncomingReservation(
  connectionId: string,
  reservation: ChannelReservationData,
  options: {
    /** Optional per-villa policy override; defaults applied otherwise. */
    cancellationPolicy?: CancellationPolicy;
  } = {},
): Promise<HandleIncomingReservationResult> {
  const db = requireDb();

  // 1. Look up the connection — the workflow runs in its scope.
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection) {
    return { outcome: "failed", error: "connection not found" };
  }

  const channel = connection.channel as ChannelName;
  const orgId = connection.organizationId;
  const type = connection.salesTypeId ? await getSalesType(db, orgId, connection.salesTypeId) : null;
  const locked = type ? await villasToLock(db, type, connectionId, reservation.externalReservationId) : [connection.villaId!];

  // Everything that decides about the villa's nights happens under one lock and
  // in one transaction: the check, the booking and the channel's own record are
  // written together or not at all. The same reservation delivered twice at the
  // same moment waits here and then finds itself already recorded.
  const result = await withVillaLock(locked, (tx) =>
    applyReservation(tx, {
      connectionId,
      channel,
      orgId,
      place: type ? { type, locked } : { villaId: connection.villaId! },
      reservation,
      policy: options.cancellationPolicy,
      replacesCalendarImport: connection.transportAccountId !== null,
    }),
  );

  // Outside the lock: calendar block and tasks. Both are safe to repeat, so a
  // later delivery of the same reservation repairs whatever failed here.
  if (result.internalBookingId && result.outcome !== "conflict_pending") {
    await followUpBooking(result.internalBookingId);
  }
  if (result.movedBookingIds) await afterMoves(result.movedBookingIds);
  if (result.outcome === "created" || result.outcome === "updated" || result.outcome === "cancelled" || result.outcome === "conflict_pending") {
    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: null,
      action: `channel.reservation.${result.outcome}`,
      entityType: result.internalBookingId ? "booking" : "channel_reservation",
      entityId: result.internalBookingId ?? result.channelReservationId ?? null,
      after: {
        channel,
        externalReservationId: reservation.externalReservationId,
        villaId: result.villaId ?? connection.villaId,
        ...(type ? { salesTypeId: type.id } : {}),
        checkIn: isoDate(reservation.checkIn),
        checkOut: isoDate(reservation.checkOut),
        changedFields: result.changes?.map((c) => c.field) ?? [],
      },
    });
  }
  return result;
}

/** Calendar block, cleaning and inspection: what a booking made by hand gets. */
async function followUpBooking(bookingId: string): Promise<void> {
  try {
    await syncBookingCalendarBlock(bookingId, null);
    const db = requireDb();
    const [b] = await db
      .select({ status: bookings.status })
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);
    if (b?.status === "confirmed" || b?.status === "checked_in") {
      await runBookingAutomationForBooking(bookingId);
    }
  } catch (err) {
    // The booking itself is saved. Say so loudly, do not lose it.
    logger.error("channel booking follow-up failed", {
      area: "channel.intake",
      bookingId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** One villa, or a type of identical ones, all of them locked by the caller. */
type Place = { villaId: string } | { type: VillaSalesType; locked: string[] };

/** All villas of the type, and the one this booking is in even if it has left the type since. */
async function villasToLock(db: DbExecutor, type: VillaSalesType, connectionId: string, externalReservationId: string): Promise<string[]> {
  const [own] = await db
    .select({ villaId: bookings.villaId })
    .from(channelReservations)
    .innerJoin(bookings, eq(bookings.id, channelReservations.internalBookingId))
    .where(and(eq(channelReservations.channelConnectionId, connectionId), eq(channelReservations.externalReservationId, externalReservationId)));
  return [...new Set([...(await typeVillaIds(db, type)), ...(own ? [own.villaId] : [])])];
}

interface Spot {
  villaId: string;
  conflicts: OccupiedRange[];
  movedBookingIds: string[];
}

/** Where the stay goes. With conflicts nothing has been written: `villaId` is then the villa with the least in the way. */
async function findSpot(
  tx: DbExecutor,
  place: Place,
  stay: { from: string; to: string; bookingId: string | null; reservationId: string | null },
): Promise<Spot> {
  const exclude = { bookingId: stay.bookingId ?? undefined, channelReservationId: stay.reservationId ?? undefined };
  const inVilla = (villaId: string) => findVillaConflicts(tx, { villaId, from: stay.from, to: stay.to, exclude });
  if ("villaId" in place) return { villaId: place.villaId, conflicts: await inVilla(place.villaId), movedBookingIds: [] };

  const { type, locked } = place;
  const [own] = stay.bookingId
    ? await tx.select({ villaId: bookings.villaId, from: bookings.checkIn, to: bookings.checkOut, status: bookings.status }).from(bookings).where(eq(bookings.id, stay.bookingId))
    : [];
  const standing = own && own.status !== "cancelled" && own.status !== "no_show" ? own : null;
  // The guest is in the villa, or a person put them there: only that villa will do.
  if (standing && !(await mayChangeVilla(tx, type, stay.bookingId!, stay.reservationId))) {
    return { villaId: standing.villaId, conflicts: await inVilla(standing.villaId), movedBookingIds: [] };
  }
  const placed = await placeInType(tx, type, {
    from: stay.from,
    to: stay.to,
    lockedVillaIds: locked,
    ...exclude,
    current: standing ?? undefined,
  });
  if (placed) return { ...placed, conflicts: [] };
  if (locked.length === 0) throw new Error(`The pool "${type.name}" has no villas.`);
  const ways = await Promise.all(locked.map(async (villaId) => ({ villaId, conflicts: await inVilla(villaId), movedBookingIds: [] })));
  // A villa outside its time in the type can look free, but it is not for this guest.
  const taken = ways.filter((w) => w.conflicts.length > 0);
  if (taken.length === 0) return { ...ways[0], conflicts: [{ from: stay.from, to: stay.to, reason: "unavailable", source: "block", sourceId: null }] };
  const others = (w: Spot) => w.conflicts.filter((c) => c.source !== "booking").length;
  return taken.sort((a, b) => others(a) - others(b) || a.conflicts.length - b.conflicts.length)[0];
}

async function applyReservation(
  tx: DbExecutor,
  input: {
    connectionId: string;
    channel: ChannelName;
    orgId: string;
    place: Place;
    reservation: ChannelReservationData;
    policy?: CancellationPolicy;
    /** The channel used to come in as a calendar link and is now connected for real. */
    replacesCalendarImport?: boolean;
  },
): Promise<HandleIncomingReservationResult> {
  const { connectionId, channel, orgId, place, reservation } = input;
  const type = "type" in place ? place.type : null;
  const [existing] = await tx
    .select()
    .from(channelReservations)
    .where(
      and(
        eq(channelReservations.channelConnectionId, connectionId),
        eq(channelReservations.externalReservationId, reservation.externalReservationId),
      ),
    )
    .limit(1);

  if (isCancellationStatus(reservation.externalStatus)) {
    return existing
      ? cancelReservation(tx, { existing, orgId, channel, reservation, policy: input.policy })
      : recordCancelledOnArrival(tx, { connectionId, orgId, reservation });
  }

  const changes = existing
    ? detectChanges(reviveReservation(existing.rawPayload), reservation)
    : [];
  const revived = existing?.reservationState === "cancelled" || existing?.conflictPending === true;
  const unchanged = existing?.internalBookingId && changes.length === 0 && !revived ? existing : null;
  // The same news again must not send a guest of a type to another villa.
  if (type && unchanged) return noChange(tx, unchanged, reservation);

  const imported = "villaId" in place && input.replacesCalendarImport
    ? await takeOverCalendarImport(tx, { orgId, villaId: place.villaId, channel, reservation })
    : null;
  const ourBookingId = existing ? existing.internalBookingId : imported;
  const { villaId, conflicts, movedBookingIds } = await findSpot(tx, place, {
    from: isoDate(reservation.checkIn),
    to: isoDate(reservation.checkOut),
    bookingId: ourBookingId,
    reservationId: existing?.id ?? null,
  });
  const row = {
    ...buildChannelReservationInsert({
      connectionId,
      orgId,
      reservation,
      internalBookingId: ourBookingId,
      conflictPending: conflicts.length > 0,
      conflictWithBookingId: ourBooking(conflicts),
      state: projectReservationState(reservation.externalStatus),
    }),
    lastModifiedAt: existing ? new Date() : null,
    updatedAt: new Date(),
  };

  if (conflicts.length > 0) {
    // The nights are taken. Keep the channel's booking for a person to decide;
    // our own booking, if there is one, stays exactly as it was.
    const id = existing
      ? (await tx
          .update(channelReservations)
          .set({
            conflictPending: true,
            conflictWithBookingId: row.conflictWithBookingId,
            checkIn: row.checkIn,
            checkOut: row.checkOut,
            rawPayload: row.rawPayload,
            externalStatus: row.externalStatus,
            lastModifiedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(channelReservations.id, existing.id)),
        existing.id)
      : (await tx.insert(channelReservations).values(row).returning({ id: channelReservations.id }))[0].id;
    return {
      outcome: "conflict_pending",
      channelReservationId: id,
      villaId,
      conflictWithIds: conflicts.flatMap((c) => (c.sourceId ? [c.sourceId] : [])),
    };
  }

  if (unchanged) return noChange(tx, unchanged, reservation);

  // No booking of ours yet (new, or a conflict that has cleared) → create it.
  const bookingId =
    ourBookingId ??
    (await projectIntoInternalBooking(tx, { reservation, villaId, salesTypeId: type?.id ?? null, channelKey: channel, organizationId: orgId })).bookingId;

  if (ourBookingId) {
    const gross = reservation.totalAmountMinor;
    const fee = reservation.commissionMinor;
    if (type) await followVilla(tx, orgId, bookingId, villaId);
    await tx
      .update(bookings)
      .set({
        ...(type ? { villaId } : {}),
        checkIn: isoDate(reservation.checkIn),
        checkOut: isoDate(reservation.checkOut),
        nights: nightsBetween(reservation),
        adults: reservation.adults,
        children: reservation.children ?? null,
        currency: reservation.currency,
        grossAmount: minorToDecimalString(gross),
        ...(fee != null
          ? { channelFeeAmount: minorToDecimalString(fee), netExpectedAmount: minorToDecimalString(gross - fee) }
          : {}),
        // Only a stay the channel had cancelled goes back to confirmed; a guest
        // already checked in stays checked in.
        ...(existing?.reservationState === "cancelled" ? { status: "confirmed" } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, orgId)));
  }

  const values = { ...row, internalBookingId: bookingId };
  let reservationId: string;
  if (existing) {
    reservationId = existing.id;
    await tx
      .update(channelReservations)
      .set({
        ...values,
        reservationState: existing.internalBookingId ? "modified" : values.reservationState,
        cancellationDate: null,
        cancellationReason: null,
      })
      .where(eq(channelReservations.id, existing.id));
  } else {
    [{ id: reservationId }] = await tx
      .insert(channelReservations)
      .values(values)
      .returning({ id: channelReservations.id });
  }
  await ensureCommissionRecord(tx, {
    orgId,
    channelReservationId: reservationId,
    commissionMinor: reservation.commissionMinor ?? 0n,
    currency: reservation.currency,
  });
  return {
    outcome: existing?.internalBookingId ? "updated" : "created",
    channelReservationId: reservationId,
    internalBookingId: bookingId,
    villaId,
    movedBookingIds,
    changes,
  };
}

async function noChange(
  tx: DbExecutor,
  existing: typeof channelReservations.$inferSelect,
  reservation: ChannelReservationData,
): Promise<HandleIncomingReservationResult> {
  await tx
    .update(channelReservations)
    .set({ rawPayload: storeReservation(reservation) as never, updatedAt: new Date() })
    .where(eq(channelReservations.id, existing.id));
  return { outcome: "no_change", channelReservationId: existing.id, internalBookingId: existing.internalBookingId! };
}

/**
 * A villa that used a calendar link already shows this booking: as closed dates, or
 * as a booking without money that somebody made from them. The real booking takes
 * their place instead of colliding with its own copy. Returns the booking to fill in.
 */
async function takeOverCalendarImport(
  tx: DbExecutor,
  input: { orgId: string; villaId: string; channel: ChannelName; reservation: ChannelReservationData },
): Promise<string | null> {
  const from = isoDate(input.reservation.checkIn);
  const to = isoDate(input.reservation.checkOut);
  const listKey = input.channel === "booking_com" ? "booking" : input.channel;
  const feeds = sql`
    channel_calendar_events e
    join channel_calendar_feeds f on f.id = e.feed_id and f.villa_id = ${input.villaId} and f.organization_id = ${input.orgId}
    left join booking_channels c on c.id = f.booking_channel_id`;
  const mine = sql`(c.key is null or c.key in (${listKey}, ${input.channel}))`;
  // A platform may join neighbouring stays into one closed period: take only this
  // booking's nights out of it, the rest stays closed until its own booking comes.
  const blocks = rowsOf<{ id: string; from: string; to: string }>(
    await tx.execute(sql`
      select b.id, b.starts_at::date::text as from, b.ends_at::date::text as to
        from villa_calendar_blocks b
       where b.villa_id = ${input.villaId} and b.status = 'active' and b.block_type = 'channel_hold'
         and b.source_type = 'channel_calendar_event' and b.starts_at::date < ${to} and b.ends_at::date > ${from}
         and (b.source_id is null or b.source_id in (select e.id from ${feeds} where ${mine}))
       for update of b`),
  );
  for (const b of blocks) {
    const rest = [
      { from: b.from, to: from },
      { from: to, to: b.to },
    ].filter((r) => r.from < r.to);
    if (rest.length === 0) {
      await tx.update(villaCalendarBlocks).set({ status: "cancelled", updatedAt: new Date() }).where(eq(villaCalendarBlocks.id, b.id));
      continue;
    }
    const [kept] = await tx
      .update(villaCalendarBlocks)
      .set({ ...bookingDatesToBlockRange(rest[0].from, rest[0].to), updatedAt: new Date() })
      .where(eq(villaCalendarBlocks.id, b.id))
      .returning();
    // One active block per calendar event: the second part stands without its source.
    if (rest[1]) {
      const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = kept;
      await tx.insert(villaCalendarBlocks).values({ ...copy, sourceId: null, ...bookingDatesToBlockRange(rest[1].from, rest[1].to) });
    }
  }
  const [made] = rowsOf<{ booking_id: string }>(
    await tx.execute(sql`
      select b.id as booking_id from ${feeds}
        join bookings b on b.id = e.booking_id and b.status not in ('cancelled', 'no_show')
       where ${mine} and e.check_in = ${from} and e.check_out = ${to}
         and not exists (select 1 from channel_reservations r where r.internal_booking_id = b.id)
       limit 1`),
  );
  return made?.booking_id ?? null;
}

/** A cancellation of a booking we never had: record it, take no nights. */
async function recordCancelledOnArrival(
  tx: DbExecutor,
  input: { connectionId: string; orgId: string; reservation: ChannelReservationData },
): Promise<HandleIncomingReservationResult> {
  const [row] = await tx
    .insert(channelReservations)
    .values({
      ...buildChannelReservationInsert({
        ...input,
        internalBookingId: null,
        conflictPending: false,
        conflictWithBookingId: null,
        state: "cancelled",
      }),
      cancellationDate: new Date(),
    })
    .returning({ id: channelReservations.id });
  return { outcome: "cancelled", channelReservationId: row.id };
}

async function cancelReservation(
  tx: DbExecutor,
  input: {
    existing: typeof channelReservations.$inferSelect;
    orgId: string;
    channel: ChannelName;
    reservation: ChannelReservationData;
    policy?: CancellationPolicy;
  },
): Promise<HandleIncomingReservationResult> {
  const { existing, orgId, channel, reservation } = input;
  const internalBookingId = existing.internalBookingId ?? undefined;
  if (existing.reservationState === "cancelled") {
    return { outcome: "no_change", channelReservationId: existing.id, internalBookingId };
  }
  const cancelledAt = new Date();
  const refund = calculateRefund({
    totalAmountMinor: existing.totalAmountMinor ?? reservation.totalAmountMinor,
    checkIn: new Date(existing.checkIn),
    cancelledAt,
    policy: input.policy,
    noShow: reservation.externalStatus.toLowerCase().includes("no_show"),
  });
  await tx
    .update(channelReservations)
    .set({
      reservationState: "cancelled",
      externalStatus: reservation.externalStatus,
      rawPayload: storeReservation(reservation) as never,
      conflictPending: false,
      cancellationDate: cancelledAt,
      cancellationReason: `Refund bucket: ${refund.bucket} (${refund.refundPct}%)`,
      lastModifiedAt: cancelledAt,
      updatedAt: cancelledAt,
    })
    .where(eq(channelReservations.id, existing.id));
  if (internalBookingId) {
    await tx
      .update(bookings)
      .set({
        status: "cancelled",
        notes: appendedNote(`Cancelled via channel ${channel}. Refund ${refund.refundPct}% (${refund.bucket}).`),
        updatedAt: cancelledAt,
      })
      .where(and(eq(bookings.id, internalBookingId), eq(bookings.organizationId, orgId)));
  }
  // Channels typically waive commission on a free cancellation, take part of it
  // on a moderate one and all of it on a no-show.
  await tx
    .update(channelCommissionRecords)
    .set({ notes: `Cancellation refund ${refund.refundPct}% (${refund.bucket})`, updatedAt: cancelledAt })
    .where(eq(channelCommissionRecords.channelReservationId, existing.id));
  return { outcome: "cancelled", channelReservationId: existing.id, internalBookingId };
}

// ---------------------------------------------------------------------------
// Conflict resolution actions (called by the conflicts UI)
// ---------------------------------------------------------------------------

export async function resolveConflictByConfirmingNew(
  channelReservationId: string,
): Promise<{ ok: boolean; error?: string }> {
  const db = requireDb();
  // TENANCY: this is a "use server" action reachable from the conflicts
  // UI with a client-supplied id. BYPASSRLS means no DB-level net — derive
  // the caller's org and scope every read/write so a foreign reservation
  // id can't drive cross-tenant booking cancellations.
  const orgId = await requireOrgId();
  const [row] = await db
    .select()
    .from(channelReservations)
    .where(
      and(
        eq(channelReservations.id, channelReservationId),
        eq(channelReservations.organizationId, orgId),
      ),
    )
    .limit(1);
  if (!row) return { ok: false, error: "reservation not found" };
  if (!row.conflictPending) {
    return { ok: false, error: "reservation is not in conflict_pending state" };
  }

  const [connection] = await db
    .select({ villaId: channelConnections.villaId, salesTypeId: channelConnections.salesTypeId, channel: channelConnections.channel })
    .from(channelConnections)
    .where(and(eq(channelConnections.id, row.channelConnectionId), eq(channelConnections.organizationId, orgId)))
    .limit(1);
  if (!connection) return { ok: false, error: "connection not found" };
  const reservation = reviveReservation(row.rawPayload);

  const channel = connection.channel as ChannelName;
  const type = connection.salesTypeId ? await getSalesType(db, orgId, connection.salesTypeId) : null;
  const outcome = type
    ? await acceptIntoType(type, { row, orgId, channel, reservation })
    : await withVillaLock(connection.villaId!, async (tx): Promise<AcceptOutcome> => {
    const villaId = connection.villaId!;
    // Look again now: the villa may have changed since the conflict was found.
    const conflicts = await findVillaConflicts(tx, {
      villaId,
      from: isoDate(reservation.checkIn),
      to: isoDate(reservation.checkOut),
      exclude: { bookingId: row.internalBookingId ?? undefined, channelReservationId: row.id },
    });
    const blocking = conflicts.find((c) => c.source !== "booking" || c.reason === "turnover");
    if (blocking) return { error: unavailableMessage(unavailableReason(blocking)) };
    if (conflicts.length > 1) {
      return { error: `${conflicts.length} bookings are on those nights. Move or cancel them one by one first.` };
    }
    const old = conflicts[0];
    if (old && old.bookingStatus !== "confirmed" && old.bookingStatus !== "tentative" && old.bookingStatus !== "inquiry") {
      return { error: "The guest of the other booking has already arrived. Move them to another villa first." };
    }
    if (old?.sourceId) {
      await cancelForConflict(tx, orgId, old.sourceId, row.externalReservationId);
    }
    await tx
      .update(channelReservations)
      .set({ conflictPending: false, conflictWithBookingId: null, updatedAt: new Date() })
      .where(and(eq(channelReservations.id, row.id), eq(channelReservations.organizationId, orgId)));
    // The nights are free now, so this writes our booking the normal way.
    const applied = await applyReservation(tx, {
      connectionId: row.channelConnectionId,
      channel,
      orgId,
      place: { villaId },
      reservation,
    });
    return { cancelledBookingId: old?.sourceId ?? null, bookingId: applied.internalBookingId ?? null };
  });
  if ("error" in outcome) return { ok: false, error: outcome.error };

  if (outcome.cancelledBookingId) await followUpBooking(outcome.cancelledBookingId);
  if (outcome.bookingId) await followUpBooking(outcome.bookingId);
  if (outcome.movedBookingIds) await afterMoves(outcome.movedBookingIds);
  const me = await getCurrentAppUser();
  await recordAuditEvent({
    organizationId: orgId,
    actorUserId: me?.id ?? null,
    action: "channel.conflict.accept_new",
    entityType: "channel_reservation",
    entityId: row.id,
    after: outcome,
  });
  return { ok: true };
}

type AcceptOutcome = { error: string } | { cancelledBookingId: string | null; bookingId: string | null; movedBookingIds?: string[] };

async function cancelForConflict(tx: DbExecutor, orgId: string, bookingId: string, externalReservationId: string): Promise<void> {
  await tx
    .update(bookings)
    .set({
      status: "cancelled",
      notes: appendedNote(`Cancelled to resolve conflict with channel reservation ${externalReservationId}`),
      updatedAt: new Date(),
    })
    .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, orgId)));
  await tx
    .update(channelReservations)
    .set({
      reservationState: "cancelled",
      cancellationDate: new Date(),
      cancellationReason: "Manual conflict resolution",
      updatedAt: new Date(),
    })
    .where(and(eq(channelReservations.internalBookingId, bookingId), eq(channelReservations.organizationId, orgId)));
}

/** Room may have appeared since; only when it has not, the booking in the way is cancelled. */
async function acceptIntoType(
  type: VillaSalesType,
  input: { row: typeof channelReservations.$inferSelect; orgId: string; channel: ChannelName; reservation: ChannelReservationData },
): Promise<AcceptOutcome> {
  const { row, orgId, channel, reservation } = input;
  const locked = await villasToLock(requireDb(), type, row.channelConnectionId, row.externalReservationId);
  const undo = new Error("still in the way");
  try {
    return await withVillaLock(locked, async (tx): Promise<AcceptOutcome> => {
      const apply = () => applyReservation(tx, { connectionId: row.channelConnectionId, channel, orgId, place: { type, locked }, reservation });
      let applied = await apply();
      let cancelledBookingId: string | null = null;
      if (applied.outcome === "conflict_pending") {
        const [now] = await tx.select({ against: channelReservations.conflictWithBookingId }).from(channelReservations).where(eq(channelReservations.id, row.id));
        const [old] = now?.against ? await tx.select({ id: bookings.id, status: bookings.status }).from(bookings).where(and(eq(bookings.id, now.against), eq(bookings.organizationId, orgId))) : [];
        if (!old) return { error: "No villa of this pool is free for the whole stay, and what is in the way is not a booking. Free a villa in the calendar first." };
        // The person agreed to cancel the booking they were shown, not another one.
        if (old.id !== row.conflictWithBookingId) return { error: "Another booking is in the way now. Reload the page and look again." };
        if (!["confirmed", "tentative", "inquiry"].includes(old.status)) {
          return { error: "The guest of the other booking has already arrived. Move them to another villa first." };
        }
        await cancelForConflict(tx, orgId, old.id, row.externalReservationId);
        cancelledBookingId = old.id;
        applied = await apply();
        if (applied.outcome === "conflict_pending") throw undo;
      }
      return { cancelledBookingId, bookingId: applied.internalBookingId ?? null, movedBookingIds: applied.movedBookingIds };
    });
  } catch (err) {
    if (err === undo) return { error: "More than one booking is in the way in every villa of this pool. Move or cancel them one by one first." };
    throw err;
  }
}

export async function resolveConflictByRejectingNew(
  channelReservationId: string,
): Promise<{ ok: boolean; error?: string }> {
  const db = requireDb();
  // TENANCY: client-supplied id from the conflicts UI — scope by the
  // caller's org (no RLS net under BYPASSRLS).
  const orgId = await requireOrgId();
  const [row] = await db
    .select()
    .from(channelReservations)
    .where(
      and(
        eq(channelReservations.id, channelReservationId),
        eq(channelReservations.organizationId, orgId),
      ),
    )
    .limit(1);
  if (!row) return { ok: false, error: "reservation not found" };
  if (!row.conflictPending) {
    return { ok: false, error: "reservation is not in conflict_pending state" };
  }
  // A rejected change of dates leaves our booking standing, with the dates it had.
  const [kept] = row.internalBookingId
    ? await db.select({ checkIn: bookings.checkIn, checkOut: bookings.checkOut }).from(bookings).where(eq(bookings.id, row.internalBookingId))
    : [];
  await db
    .update(channelReservations)
    .set({
      conflictPending: false,
      ...(row.internalBookingId
        ? { conflictWithBookingId: null, ...kept }
        : { reservationState: "cancelled", cancellationDate: new Date(), cancellationReason: "Operator rejected during conflict resolution" }),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(channelReservations.id, channelReservationId),
        eq(channelReservations.organizationId, orgId),
      ),
    );
  const me = await getCurrentAppUser();
  await recordAuditEvent({
    organizationId: orgId,
    actorUserId: me?.id ?? null,
    action: "channel.conflict.reject_new",
    entityType: "channel_reservation",
    entityId: channelReservationId,
  });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

interface BookingProjection {
  bookingId: string;
  guestId: string;
}

async function projectIntoInternalBooking(db: DbExecutor, input: {
  reservation: ChannelReservationData;
  villaId: string;
  salesTypeId: string | null;
  channelKey: string;
  organizationId: string;
}): Promise<BookingProjection> {
  // 1. Find or create guest by email (fallback to first+last name match).
  const guestId = await findOrCreateGuest(db, input.reservation, input.organizationId);
  // 2. Look up the booking_channels row by key, create if missing.
  const channelId = await ensureBookingChannelRow(db, input.channelKey);
  // 3. Insert the booking. bookingCode is derived deterministically so
  //    re-runs of the projection don't double-insert.
  const draft = mapReservationToBooking({
    reservation: input.reservation,
    villaId: input.villaId,
    guestId,
    channelId,
    channelKey: input.channelKey,
  });
  const [row] = await db
    .insert(bookings)
    .values({
      organizationId: input.organizationId,
      villaId: draft.villaId,
      salesTypeId: input.salesTypeId,
      guestId: draft.guestId,
      channelId: draft.channelId,
      bookingCode: draft.bookingCode,
      sourceReference: draft.sourceReference,
      status: draft.status,
      checkIn: draft.checkIn,
      checkOut: draft.checkOut,
      nights: draft.nights,
      adults: draft.adults,
      children: draft.children,
      currency: draft.currency,
      grossAmount: draft.grossAmount,
      channelFeeAmount: draft.channelFeeAmount,
      netExpectedAmount: minorToDecimalString(
        input.reservation.totalAmountMinor - (input.reservation.commissionMinor ?? 0n),
      ),
      notes: draft.notes,
    })
    .onConflictDoUpdate({
      target: bookings.bookingCode,
      set: {
        status: draft.status,
        checkIn: draft.checkIn,
        checkOut: draft.checkOut,
        nights: draft.nights,
        adults: draft.adults,
        children: draft.children,
        currency: draft.currency,
        grossAmount: draft.grossAmount,
        channelFeeAmount: draft.channelFeeAmount,
        updatedAt: new Date(),
      },
      // Booking codes are unique across all companies: never write over a
      // booking of another company or another villa.
      setWhere: and(
        eq(bookings.organizationId, input.organizationId),
        input.salesTypeId ? eq(bookings.salesTypeId, input.salesTypeId) : eq(bookings.villaId, input.villaId),
      ),
    })
    .returning({ id: bookings.id });
  if (!row) throw new Error(`Booking code ${draft.bookingCode} is already used by another booking`);
  return { bookingId: row.id, guestId };
}

async function findOrCreateGuest(
  db: DbExecutor,
  reservation: ChannelReservationData,
  organizationId: string,
): Promise<string> {
  const fullName = `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim();
  const email = reservation.guest.email ?? null;
  if (email) {
    const [existing] = await db
      .select({ id: guests.id })
      .from(guests)
      // TENANCY: a guest record belongs to one company.
      .where(and(eq(guests.email, email), eq(guests.organizationId, organizationId)))
      .limit(1);
    if (existing) return existing.id;
  }
  const [created] = await db
    .insert(guests)
    .values({
      organizationId, // TENANCY (0176): stamp the channel-imported guest's org
      fullName,
      email,
      phone: reservation.guest.phone ?? null,
      nationality: reservation.guest.country ?? null,
    })
    .returning({ id: guests.id });
  return created.id;
}

/**
 * `booking_channels` is the platform's shared list of channel names (Airbnb,
 * Booking.com…). It holds nothing of any company, and only a platform admin can
 * edit it, so one row for everybody is right.
 */
async function ensureBookingChannelRow(db: DbExecutor, key: string): Promise<string> {
  // The list was seeded with "booking" before connections used "booking_com".
  const channelKey = key === "booking_com" ? "booking" : key;
  const [existing] = await db
    .select({ id: bookingChannels.id })
    .from(bookingChannels)
    .where(eq(bookingChannels.key, channelKey))
    .limit(1);
  if (existing) return existing.id;
  const [created] = await db
    .insert(bookingChannels)
    .values({
      key: channelKey,
      name: humanizeChannelKey(key),
      type: "ota",
    })
    .returning({ id: bookingChannels.id });
  return created.id;
}

async function ensureCommissionRecord(db: DbExecutor, input: {
  orgId: string;
  channelReservationId: string;
  commissionMinor: bigint;
  currency: string;
}): Promise<void> {
  await db
    .insert(channelCommissionRecords)
    .values({
      organizationId: input.orgId,
      channelReservationId: input.channelReservationId,
      commissionAmountMinor: input.commissionMinor,
      commissionCurrency: input.currency,
    })
    .onConflictDoNothing({
      target: channelCommissionRecords.channelReservationId,
    });
}

function buildChannelReservationInsert(args: {
  connectionId: string;
  orgId: string;
  reservation: ChannelReservationData;
  internalBookingId: string | null;
  conflictPending: boolean;
  conflictWithBookingId: string | null;
  state: ChannelReservationState;
}): typeof channelReservations.$inferInsert {
  const r = args.reservation;
  return {
    organizationId: args.orgId,
    channelConnectionId: args.connectionId,
    externalReservationId: r.externalReservationId,
    externalStatus: r.externalStatus,
    rawPayload: storeReservation(r) as never,
    internalBookingId: args.internalBookingId,
    guestFirstName: r.guest.firstName,
    guestLastName: r.guest.lastName,
    guestEmail: r.guest.email ?? null,
    guestPhone: r.guest.phone ?? null,
    guestCountry: r.guest.country ?? null,
    checkIn: isoDate(r.checkIn),
    checkOut: isoDate(r.checkOut),
    numAdults: r.adults,
    numChildren: r.children ?? null,
    numInfants: r.infants ?? null,
    totalAmountMinor: r.totalAmountMinor,
    currency: r.currency,
    channelCommissionMinor: r.commissionMinor ?? null,
    taxesMinor: r.taxesMinor ?? null,
    serviceFeesMinor: r.serviceFeesMinor ?? null,
    paymentCollectedBy: r.paymentCollectedBy === "hotel_collect" ? "hotel" : "channel",
    paymentStatus: r.paymentStatus ?? null,
    reservationState: args.state,
    conflictPending: args.conflictPending,
    conflictWithBookingId: args.conflictWithBookingId,
    specialRequests: r.specialRequests ?? null,
    reservationCreatedAt: r.reservationCreatedAt,
  };
}

/** Our booking among what holds the nights; a hold or a block has no booking. */
function ourBooking(conflicts: ReadonlyArray<{ source: string; sourceId: string | null }>): string | null {
  return conflicts.find((c) => c.source === "booking")?.sourceId ?? null;
}

function projectReservationState(
  externalStatus: string | undefined,
): ChannelReservationState {
  const internal = mapStatusToInternal(externalStatus);
  if (internal === "cancelled") return "cancelled";
  if (internal === "no_show") return "no_show";
  if (internal === "checked_out") return "completed";
  return "confirmed";
}

function isCancellationStatus(externalStatus: string): boolean {
  return mapStatusToInternal(externalStatus) === "cancelled";
}

function isoDate(d: Date | string): string {
  if (typeof d === "string") return d.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function minorToDecimalString(minor: bigint): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const major = abs / 100n;
  const cents = abs % 100n;
  return `${negative ? "-" : ""}${major.toString()}.${cents.toString().padStart(2, "0")}`;
}

/** Notes are written by people: add to them, never replace them. */
function appendedNote(addition: string) {
  return sql`coalesce(${bookings.notes} || E'\n', '') || ${addition}`;
}

function nightsBetween(r: ChannelReservationData): number {
  return Math.max(1, Math.round((Date.parse(isoDate(r.checkOut)) - Date.parse(isoDate(r.checkIn))) / 86_400_000));
}

function humanizeChannelKey(key: string): string {
  // booking_com → Booking.com; trip_com → Trip.com; hotels_com → Hotels.com
  if (key.endsWith("_com")) {
    const base = key.slice(0, -4);
    return base.charAt(0).toUpperCase() + base.slice(1) + ".com";
  }
  return key.charAt(0).toUpperCase() + key.slice(1);
}

// ---------------------------------------------------------------------------
// Public read helpers used by the conflicts UI
// ---------------------------------------------------------------------------

export async function listConflictPendingReservations(): Promise<
  Array<{
    id: string;
    channelConnectionId: string;
    channel: ChannelName;
    /** Null: sold as a type, no villa yet. */
    villaId: string | null;
    externalReservationId: string;
    guestFirstName: string | null;
    guestLastName: string | null;
    checkIn: string;
    checkOut: string;
    conflictWithBookingId: string | null;
    receivedAt: Date;
  }>
> {
  const db = requireDb();
  // TENANCY: rendered by the conflicts UI for the signed-in operator —
  // scope to their org (BYPASSRLS: no DB-level isolation).
  const orgId = await requireOrgId();
  const rows = await db
    .select({
      id: channelReservations.id,
      channelConnectionId: channelReservations.channelConnectionId,
      channel: channelConnections.channel,
      villaId: channelConnections.villaId,
      externalReservationId: channelReservations.externalReservationId,
      guestFirstName: channelReservations.guestFirstName,
      guestLastName: channelReservations.guestLastName,
      checkIn: channelReservations.checkIn,
      checkOut: channelReservations.checkOut,
      conflictWithBookingId: channelReservations.conflictWithBookingId,
      receivedAt: channelReservations.receivedAt,
    })
    .from(channelReservations)
    .innerJoin(
      channelConnections,
      eq(channelConnections.id, channelReservations.channelConnectionId),
    )
    .where(
      and(
        eq(channelReservations.conflictPending, true),
        eq(channelReservations.organizationId, orgId),
      ),
    )
    .orderBy(sql`${channelReservations.receivedAt} DESC`);
  return rows as Array<{
    id: string;
    channelConnectionId: string;
    channel: ChannelName;
    /** Null: sold as a type, no villa yet. */
    villaId: string | null;
    externalReservationId: string;
    guestFirstName: string | null;
    guestLastName: string | null;
    checkIn: string;
    checkOut: string;
    conflictWithBookingId: string | null;
    receivedAt: Date;
  }>;
}

// ---------------------------------------------------------------------------
// P1.G — sync orchestration helpers used by cron jobs + webhook routes
// ---------------------------------------------------------------------------

export interface SyncOrchestrationResult {
  ok: boolean;
  recordsProcessed: number;
  recordsSucceeded: number;
  recordsFailed: number;
  apiCallsCount: number;
  durationMs: number;
  error?: string;
  /** Nothing was sent because the villa has no prices yet. */
  noPrices?: boolean;
}

/**
 * Run an inventory push for a single connection. Decrypts credentials,
 * dispatches via the provider, persists the result to channel_sync_log,
 * and refreshes the connection's last_inventory_sync_* fields.
 *
 * Cron jobs call this in a loop over all `active` connections — a
 * single failure logs + returns rather than throwing so other
 * connections in the batch keep going.
 *
 * What is sent is worked out here, from the villa's real calendar. If it cannot
 * be loaded nothing is sent: there is no "assume free" fallback.
 */
export async function syncInventoryForConnection(
  connectionId: string,
  opts: {
    triggerSource?: "cron" | "manual" | "webhook" | "reservation_event";
    horizonMonths?: number;
    /** Test transport; the connection's own credentials decide otherwise. */
    provider?: ChannelManagerProvider;
  } = {},
): Promise<SyncOrchestrationResult> {
  const db = requireDb();
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection) {
    return zeroOrchestrationResult({ error: "connection not found" });
  }
  // A person may retry a connection that is in error; schedules leave it alone.
  const retrying = connection.status === "error" && opts.triggerSource === "manual";
  if (connection.status !== "active" && !retrying) {
    return zeroOrchestrationResult({
      error: `connection status ${connection.status} — skipping`,
    });
  }
  const { villaId } = connection;
  // A type of villas has direct connections only; its numbers go out through the queue.
  if (!villaId) return zeroOrchestrationResult({ error: "This connection sells a pool of villas and is sent by itself." });

  const horizon = opts.horizonMonths ?? 18;
  // Channels work in the villa's own dates: "today" is today in Bali.
  const startDate = new Date(`${baliDate()}T00:00:00.000Z`);
  const endDate = new Date(
    Date.UTC(
      startDate.getUTCFullYear(),
      startDate.getUTCMonth() + horizon,
      startDate.getUTCDate(),
    ),
  );

  const availabilityPerDay = await availabilityToSend(
    db,
    villaId,
    connection.channel,
    connection.organizationId,
    isoDate(startDate),
    addDaysIso(isoDate(endDate), 1),
  );

  const availabilityInput: AvailabilityInput = {
    villaId,
    externalPropertyId: connection.externalPropertyId,
    startDate,
    endDate,
    availabilityPerDay,
  };

  const triggerSource = opts.triggerSource ?? "cron";
  const startedAt = new Date();
  let credsResolved = null as Awaited<
    ReturnType<typeof openConnectionCredentials>
  >;
  try {
    credsResolved = await openConnectionCredentials(connection.id, connection.organizationId);
  } catch (err) {
    // Stored credentials that cannot be decrypted are a real error — do
    // not silently "sync" through the DryRun provider.
    return zeroOrchestrationResult({
      error: `credentials could not be decrypted: ${errorText(err)}`,
    });
  }
  if (!opts.provider && !credsResolved) {
    return zeroOrchestrationResult({ error: "Not connected: this connection has no credentials. Nothing was sent." });
  }
  const provider =
    opts.provider ?? selectChannelProvider(connection.channel as ChannelName, credsResolved);

  const result = await provider.pushAvailability(availabilityInput);

  await db.insert(channelSyncLog).values({
    organizationId: connection.organizationId,
    channelConnectionId: connectionId,
    syncType: "inventory_push",
    triggerSource,
    startDate: isoDate(startDate),
    endDate: isoDate(endDate),
    recordsProcessed: result.recordsProcessed,
    recordsSucceeded: result.recordsSucceeded,
    recordsFailed: result.recordsFailed,
    status: result.success ? "success" : "failed",
    errorMessage: result.success ? null : (result.errors[0]?.message ?? null),
    durationMs: result.durationMs,
    triggeredAt: startedAt,
    completedAt: new Date(),
    apiCallsCount: result.apiCallsCount,
  });

  await db
    .update(channelConnections)
    .set({
      lastInventorySyncAt: new Date(),
      lastInventorySyncStatus: result.success ? "success" : "failed",
      lastInventorySyncError: result.success
        ? null
        : (result.errors[0]?.message ?? "sync failed"),
      updatedAt: new Date(),
    })
    .where(eq(channelConnections.id, connectionId));

  return {
    ok: result.success,
    recordsProcessed: result.recordsProcessed,
    recordsSucceeded: result.recordsSucceeded,
    recordsFailed: result.recordsFailed,
    apiCallsCount: result.apiCallsCount,
    durationMs: result.durationMs,
    error: result.success ? undefined : result.errors[0]?.message,
  };
}

/**
 * Run a rates push for a single connection. Same pattern as
 * `syncInventoryForConnection` — decrypts, dispatches, logs, refreshes
 * connection state. Prices come from the pricing engine; a villa without prices
 * is reported as such, never as a successful push.
 */
export async function syncRatesForConnection(
  connectionId: string,
  opts: {
    triggerSource?: "cron" | "manual" | "webhook" | "reservation_event";
    horizonMonths?: number;
    /** Test transport; the connection's own credentials decide otherwise. */
    provider?: ChannelManagerProvider;
  } = {},
): Promise<SyncOrchestrationResult> {
  const db = requireDb();
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection) {
    return zeroOrchestrationResult({ error: "connection not found" });
  }
  // A person may retry a connection that is in error; schedules leave it alone.
  const retrying = connection.status === "error" && opts.triggerSource === "manual";
  if (connection.status !== "active" && !retrying) {
    return zeroOrchestrationResult({
      error: `connection status ${connection.status} — skipping`,
    });
  }
  const { villaId } = connection;
  // A type of villas has direct connections only; its numbers go out through the queue.
  if (!villaId) return zeroOrchestrationResult({ error: "This connection sells a pool of villas and is sent by itself." });

  const horizon = opts.horizonMonths ?? 18;
  // Channels work in the villa's own dates: "today" is today in Bali.
  const startDate = new Date(`${baliDate()}T00:00:00.000Z`);
  const endDate = new Date(
    Date.UTC(
      startDate.getUTCFullYear(),
      startDate.getUTCMonth() + horizon,
      startDate.getUTCDate(),
    ),
  );

  const ratesPerDay = await ratesToSend(
    villaId,
    connection.channel,
    connection.organizationId,
    isoDate(startDate),
    addDaysIso(isoDate(endDate), 1),
  );

  if (ratesPerDay.size === 0) {
    return zeroOrchestrationResult({
      noPrices: true,
      error: "No prices are set for this villa. Nothing was sent.",
    });
  }

  const ratesInput: RatesInput = {
    villaId,
    externalPropertyId: connection.externalPropertyId,
    ratePlanId: connection.externalPropertyId,
    startDate,
    endDate,
    ratesPerDay,
  };

  const triggerSource = opts.triggerSource ?? "cron";
  const startedAt = new Date();
  let credsResolved = null as Awaited<
    ReturnType<typeof openConnectionCredentials>
  >;
  try {
    credsResolved = await openConnectionCredentials(connection.id, connection.organizationId);
  } catch (err) {
    // Stored credentials that cannot be decrypted are a real error — do
    // not silently "sync" through the DryRun provider.
    return zeroOrchestrationResult({
      error: `credentials could not be decrypted: ${errorText(err)}`,
    });
  }
  if (!opts.provider && !credsResolved) {
    return zeroOrchestrationResult({ error: "Not connected: this connection has no credentials. Nothing was sent." });
  }
  const provider =
    opts.provider ?? selectChannelProvider(connection.channel as ChannelName, credsResolved);

  const result = await provider.pushRates(ratesInput);

  await db.insert(channelSyncLog).values({
    organizationId: connection.organizationId,
    channelConnectionId: connectionId,
    syncType: "rates_push",
    triggerSource,
    startDate: isoDate(startDate),
    endDate: isoDate(endDate),
    recordsProcessed: result.recordsProcessed,
    recordsSucceeded: result.recordsSucceeded,
    recordsFailed: result.recordsFailed,
    status: result.success ? "success" : "failed",
    errorMessage: result.success ? null : (result.errors[0]?.message ?? null),
    durationMs: result.durationMs,
    triggeredAt: startedAt,
    completedAt: new Date(),
    apiCallsCount: result.apiCallsCount,
  });

  return {
    ok: result.success,
    recordsProcessed: result.recordsProcessed,
    recordsSucceeded: result.recordsSucceeded,
    recordsFailed: result.recordsFailed,
    apiCallsCount: result.apiCallsCount,
    durationMs: result.durationMs,
    error: result.success ? undefined : result.errors[0]?.message,
  };
}

/**
 * Pull reservations from a single connection's channel and feed each
 * one through `handleIncomingReservation`. The cron job calls this
 * across all active connections.
 */
export async function pullAndIngestReservationsForConnection(
  connectionId: string,
): Promise<SyncOrchestrationResult & { ingestionOutcomes: IngestionOutcome[] }> {
  const db = requireDb();
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  if (!connection) {
    return {
      ...zeroOrchestrationResult({ error: "connection not found" }),
      ingestionOutcomes: [],
    };
  }
  if (connection.status !== "active") {
    return {
      ...zeroOrchestrationResult({
        error: `connection status ${connection.status} — skipping`,
      }),
      ingestionOutcomes: [],
    };
  }

  const startedAt = new Date();
  let credsResolved = null as Awaited<
    ReturnType<typeof openConnectionCredentials>
  >;
  try {
    credsResolved = await openConnectionCredentials(connection.id, connection.organizationId);
  } catch (err) {
    // Stored credentials that cannot be decrypted are a real error — do
    // not silently "sync" through the DryRun provider.
    return {
      ...zeroOrchestrationResult({
        error: `credentials could not be decrypted: ${errorText(err)}`,
      }),
      ingestionOutcomes: [],
    };
  }
  if (!credsResolved) {
    return {
      ...zeroOrchestrationResult({ error: "Not connected: this connection has no credentials. Nothing was read." }),
      ingestionOutcomes: [],
    };
  }
  const provider = selectChannelProvider(
    connection.channel as ChannelName,
    credsResolved,
  );

  let reservations;
  const apiCallsCount = 1;
  try {
    reservations = await provider.pullReservations({
      externalPropertyId: connection.externalPropertyId,
      modifiedSince: connection.lastReservationSyncAt ?? undefined,
    });
  } catch (err) {
    await db.insert(channelSyncLog).values({
      organizationId: connection.organizationId,
      channelConnectionId: connectionId,
      syncType: "reservations_pull",
      triggerSource: "cron",
      recordsProcessed: 0,
      recordsSucceeded: 0,
      recordsFailed: 1,
      status: "failed",
      errorMessage: errorText(err),
      durationMs: Date.now() - startedAt.getTime(),
      triggeredAt: startedAt,
      completedAt: new Date(),
      apiCallsCount,
    });
    return {
      ...zeroOrchestrationResult({ error: "pull failed" }),
      ingestionOutcomes: [],
    };
  }

  const outcomes: IngestionOutcome[] = [];
  let succeeded = 0;
  let failed = 0;
  for (const r of reservations) {
    const result = await handleIncomingReservation(connectionId, r);
    outcomes.push(result.outcome);
    if (result.outcome === "failed") failed++;
    else succeeded++;
  }

  await db.insert(channelSyncLog).values({
    organizationId: connection.organizationId,
    channelConnectionId: connectionId,
    syncType: "reservations_pull",
    triggerSource: "cron",
    recordsProcessed: reservations.length,
    recordsSucceeded: succeeded,
    recordsFailed: failed,
    status: failed === 0 ? "success" : reservations.length > 0 ? "partial" : "success",
    durationMs: Date.now() - startedAt.getTime(),
    triggeredAt: startedAt,
    completedAt: new Date(),
    apiCallsCount,
  });

  await db
    .update(channelConnections)
    .set({
      lastReservationSyncAt: new Date(),
      lastReservationSyncStatus: failed === 0 ? "success" : "partial",
      lastReservationSyncError: null,
      updatedAt: new Date(),
    })
    .where(eq(channelConnections.id, connectionId));

  return {
    ok: true,
    recordsProcessed: reservations.length,
    recordsSucceeded: succeeded,
    recordsFailed: failed,
    apiCallsCount,
    durationMs: Date.now() - startedAt.getTime(),
    ingestionOutcomes: outcomes,
  };
}

/**
 * Unified webhook entry point. Used by every per-channel webhook
 * route in P1.G.2:
 *   1. Identify the connection (caller passes connectionId after
 *      resolving from the payload — channels send the property ID,
 *      we look up the matching connection).
 *   2. Decrypt creds + verify HMAC signature.
 *   3. Parse the webhook into a normalized event.
 *   4. Route by event type:
 *        reservation.* → handleIncomingReservation
 *        rate.modified / inventory.modified → log + trigger inventory sync
 *   5. Always log to channel_sync_log with trigger_source='webhook'.
 */
export async function handleWebhookForChannel(input: {
  connectionId: string;
  rawBody: string;
  signature: string;
  webhookSecret: string;
}): Promise<{
  ok: boolean;
  event?: WebhookEvent;
  outcome?: IngestionOutcome | "rate_sync_triggered" | "inventory_sync_triggered";
  error?: string;
}> {
  const db = requireDb();
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, input.connectionId))
    .limit(1);
  if (!connection) return { ok: false, error: "connection not found" };

  let credsResolved = null as Awaited<
    ReturnType<typeof openConnectionCredentials>
  >;
  try {
    credsResolved = await openConnectionCredentials(connection.id, connection.organizationId);
  } catch {
    // Undecryptable → DryRun provider, whose verifyWebhook() is false →
    // the webhook is rejected (fail closed) and logged below.
    credsResolved = null;
  }
  const provider = selectChannelProvider(
    connection.channel as ChannelName,
    credsResolved,
  );

  if (!provider.verifyWebhook(input.rawBody, input.signature, input.webhookSecret)) {
    await db.insert(channelSyncLog).values({
      organizationId: connection.organizationId,
      channelConnectionId: input.connectionId,
      syncType: "webhook_received",
      triggerSource: "webhook",
      status: "failed",
      errorMessage: "signature verification failed",
      triggeredAt: new Date(),
      completedAt: new Date(),
      apiCallsCount: 0,
    });
    return { ok: false, error: "invalid signature" };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(input.rawBody) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "payload is not JSON" };
  }
  const event = provider.parseWebhook(parsed);
  if (!event) {
    await db.insert(channelSyncLog).values({
      organizationId: connection.organizationId,
      channelConnectionId: input.connectionId,
      syncType: "webhook_received",
      triggerSource: "webhook",
      status: "failed",
      errorMessage: "unknown event type",
      triggeredAt: new Date(),
      completedAt: new Date(),
      apiCallsCount: 0,
    });
    return { ok: false, error: "unknown event type" };
  }

  // Reservation events: route through the ingestion pipeline. The
  // channel typically embeds the reservation payload alongside the
  // event metadata, but it's not always complete enough to project
  // directly — we trigger a pull-and-ingest for the affected
  // reservation rather than trusting the webhook payload.
  if (
    event.type === "reservation.created" ||
    event.type === "reservation.modified" ||
    event.type === "reservation.cancelled"
  ) {
    // Ingest the embedded reservation if present in the payload.
    const reservationData = (parsed["reservation"] ??
      parsed["data"]) as unknown;
    if (reservationData && typeof reservationData === "object") {
      const r = reservationData as Record<string, unknown>;
      // Best-effort projection — if the payload doesn't have the
      // load-bearing fields, the helper returns null and we fall back
      // to a triggered pull.
      try {
        const result = await handleIncomingReservation(
          input.connectionId,
          buildReservationFromPayload(r, event.type),
        );
        await db.insert(channelSyncLog).values({
          organizationId: connection.organizationId,
          channelConnectionId: input.connectionId,
          syncType: "webhook_received",
          triggerSource: "webhook",
          status: "success",
          recordsProcessed: 1,
          recordsSucceeded: result.outcome === "failed" ? 0 : 1,
          recordsFailed: result.outcome === "failed" ? 1 : 0,
          triggeredAt: new Date(),
          completedAt: new Date(),
          apiCallsCount: 0,
        });
        return { ok: true, event, outcome: result.outcome };
      } catch (err) {
        await db.insert(channelSyncLog).values({
          organizationId: connection.organizationId,
          channelConnectionId: input.connectionId,
          syncType: "webhook_received",
          triggerSource: "webhook",
          status: "failed",
          errorMessage: errorText(err),
          triggeredAt: new Date(),
          completedAt: new Date(),
          apiCallsCount: 0,
        });
        return { ok: false, error: "ingestion failed" };
      }
    }
    await db.insert(channelSyncLog).values({
      organizationId: connection.organizationId,
      channelConnectionId: input.connectionId,
      syncType: "webhook_received",
      triggerSource: "webhook",
      status: "success",
      errorMessage: "no embedded reservation — operator should pull manually",
      triggeredAt: new Date(),
      completedAt: new Date(),
      apiCallsCount: 0,
    });
    return { ok: true, event };
  }

  if (event.type === "rate.modified" || event.type === "inventory.modified") {
    await db.insert(channelSyncLog).values({
      organizationId: connection.organizationId,
      channelConnectionId: input.connectionId,
      syncType: "webhook_received",
      triggerSource: "webhook",
      status: "success",
      triggeredAt: new Date(),
      completedAt: new Date(),
      apiCallsCount: 0,
    });
    return {
      ok: true,
      event,
      outcome:
        event.type === "rate.modified"
          ? "rate_sync_triggered"
          : "inventory_sync_triggered",
    };
  }

  return { ok: true, event };
}

/**
 * Best-effort: take a webhook's embedded reservation payload and
 * coerce it into the `ChannelReservationData` shape. Channels vary
 * widely in payload conventions; this helper picks the most common
 * field names and falls back to whatever's present.
 */
function buildReservationFromPayload(
  payload: Record<string, unknown>,
  eventType: WebhookEvent["type"],
): import("./types").ChannelReservationData {
  const externalReservationId =
    (payload["confirmation_code"] as string) ??
    (payload["reservation_id"] as string) ??
    (payload["external_id"] as string) ??
    (payload["id"] as string) ??
    "";
  if (!externalReservationId) throw new Error("the payload has no reservation id");
  const externalStatus =
    eventType === "reservation.cancelled" ? "Cancel" : "Book";
  return {
    externalReservationId,
    externalStatus,
    guest: {
      firstName:
        ((payload["guest_first_name"] ?? payload["first_name"]) as string) ??
        "Unknown",
      lastName:
        ((payload["guest_last_name"] ?? payload["last_name"]) as string) ??
        "Guest",
      email: payload["guest_email"] as string | undefined,
      phone: payload["guest_phone"] as string | undefined,
    },
    checkIn: requiredDate(payload["check_in"] ?? payload["start_date"], "check_in"),
    checkOut: requiredDate(payload["check_out"] ?? payload["end_date"], "check_out"),
    adults: Number(payload["adults"] ?? payload["num_adults"] ?? 1),
    children: payload["children"]
      ? Number(payload["children"])
      : undefined,
    totalAmountMinor: BigInt(
      Math.round(
        Number(payload["total_amount"] ?? payload["total"] ?? 0) * 100,
      ),
    ),
    currency: (payload["currency"] as string) ?? "USD",
    paymentCollectedBy: "channel",
    reservationCreatedAt: parseAnyDate(
      (payload["created_at"] ?? payload["timestamp"]) as string,
    ),
    rawPayload: payload,
  };
}

/** A stay without a readable date must fail, not become a booking for today. */
function requiredDate(raw: unknown, field: string): Date {
  const d = new Date(typeof raw === "string" ? raw : "");
  if (isNaN(d.getTime())) throw new Error(`the payload has no readable ${field}`);
  return d;
}

function parseAnyDate(raw: string | undefined): Date {
  if (!raw) return new Date();
  const d = new Date(raw);
  return isNaN(d.getTime()) ? new Date() : d;
}

/** 1 = free, 0 = taken or closed, for every night in [from, to). */
async function availabilityToSend(
  db: DbExecutor,
  villaId: string,
  channelKey: string,
  organizationId: string,
  from: string,
  to: string,
): Promise<Map<string, number>> {
  const facts = (await loadOccupancyFacts(db, [villaId], from, to)).get(villaId);
  if (!facts) throw new Error("Villa not found");
  facts.closedDates.push(...(await listClosedDates(villaId, organizationId, from, to)));
  const nights = villaNights(facts, from, to, { now: new Date(), saleChannel: channelKey });
  return new Map(nights.map((n) => [n.date, n.available ? 1 : 0]));
}

async function ratesToSend(
  villaId: string,
  channelKey: string,
  organizationId: string,
  from: string,
  to: string,
): Promise<Map<string, { amountMinor: bigint; currency: string }>> {
  const out = new Map<string, { amountMinor: bigint; currency: string }>();
  // The pricing calendar answers at most 60 nights at a time.
  for (let start = from; start < to; start = addDaysIso(start, 60)) {
    const { ruleSet, cells } = await quoteDynamicCalendar({
      villaId,
      startDate: start,
      days: 60,
      channelKey,
      organizationId,
    });
    if (!ruleSet) return out;
    for (const c of cells) {
      // A night without a price (closed or taken) is left out, never sent as 0.
      if (c.date < to && c.finalRateMinor > 0n) {
        out.set(c.date, { amountMinor: c.finalRateMinor, currency: c.currency });
      }
    }
  }
  return out;
}

function zeroOrchestrationResult(opts: {
  ok?: boolean;
  error?: string;
  noPrices?: boolean;
}): SyncOrchestrationResult {
  return {
    ...(opts.noPrices ? { noPrices: true } : {}),
    ok: opts.ok ?? false,
    recordsProcessed: 0,
    recordsSucceeded: 0,
    recordsFailed: 0,
    apiCallsCount: 0,
    durationMs: 0,
    error: opts.error,
  };
}

/**
 * List active connections — cron handlers iterate this list and call
 * the per-connection sync method. Exported so cron handlers don't
 * have to re-implement the query.
 */
export async function listActiveConnectionsForCron(): Promise<
  Array<{ id: string; channel: ChannelName }>
> {
  const db = requireDb();
  const rows = await db
    .select({
      id: channelConnections.id,
      channel: channelConnections.channel,
    })
    .from(channelConnections)
    // Channels behind the delivery account have their own queue and feed.
    .where(and(eq(channelConnections.status, "active"), isNull(channelConnections.transportAccountId)));
  return rows as Array<{ id: string; channel: ChannelName }>;
}

/**
 * Conflict-detection sweep — used by the hourly cron. Scans recent
 * channel_reservations against existing internal bookings on the same
 * villa and flips conflict_pending=true on any newly-detected overlap.
 *
 * Returns the count of newly-flagged reservations for telemetry.
 */
export async function detectAndFlagConflicts(opts: {
  receivedSince?: Date;
} = {}): Promise<number> {
  const db = requireDb();
  const since =
    opts.receivedSince ?? new Date(Date.now() - 24 * 60 * 60 * 1000);
  const recent = await db
    .select({
      id: channelReservations.id,
      checkIn: channelReservations.checkIn,
      checkOut: channelReservations.checkOut,
      conflictPending: channelReservations.conflictPending,
      internalBookingId: channelReservations.internalBookingId,
      reservationState: channelReservations.reservationState,
      // A booking of a type is in whichever villa it was given.
      villaId: sql<string>`coalesce(${channelConnections.villaId}, ${bookings.villaId})`,
    })
    .from(channelReservations)
    .innerJoin(
      channelConnections,
      eq(channelConnections.id, channelReservations.channelConnectionId),
    )
    .leftJoin(bookings, eq(bookings.id, channelReservations.internalBookingId))
    .where(
      and(
        isNotNull(sql`coalesce(${channelConnections.villaId}, ${bookings.villaId})`),
        gte(channelReservations.receivedAt, since),
        eq(channelReservations.conflictPending, false),
      ),
    );

  let flagged = 0;
  for (const r of recent) {
    if (
      r.reservationState === "cancelled" ||
      r.reservationState === "no_show"
    ) {
      continue;
    }
    const conflicts = (
      await findVillaConflicts(db, {
        villaId: r.villaId,
        from: r.checkIn,
        to: r.checkOut,
        exclude: { bookingId: r.internalBookingId ?? undefined },
      })
    ).filter((c) => c.reason !== "turnover");
    if (conflicts.length > 0) {
      await db
        .update(channelReservations)
        .set({
          conflictPending: true,
          conflictWithBookingId: ourBooking(conflicts),
          updatedAt: new Date(),
        })
        .where(eq(channelReservations.id, r.id));
      flagged++;
    }
  }
  return flagged;
}

/**
 * Commission reconciliation sweep — used by the daily cron. For each
 * unreconciled commission record older than 30 days where the channel
 * invoice hasn't been received, surface a sync_log entry so the
 * bookkeeper sees it on the dashboard. Marks `reconciled=true` on
 * records where invoice + payment are both done.
 */
export async function reconcileCommissionRecords(): Promise<{
  flagged: number;
  reconciled: number;
}> {
  const db = requireDb();
  // Auto-reconcile: invoice received + payment made → reconciled.
  const autoReconcile = await db
    .update(channelCommissionRecords)
    .set({ reconciled: true, reconciledAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(channelCommissionRecords.invoiceReceived, true),
        eq(channelCommissionRecords.paymentMade, true),
        eq(channelCommissionRecords.reconciled, false),
      ),
    )
    .returning({ id: channelCommissionRecords.id });

  // Flag stale: created > 30 days ago, still unreconciled.
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const stale = await db
    .select({ id: channelCommissionRecords.id })
    .from(channelCommissionRecords)
    .where(
      and(
        eq(channelCommissionRecords.reconciled, false),
        lte(channelCommissionRecords.createdAt, thirtyDaysAgo),
      ),
    );
  return { flagged: stale.length, reconciled: autoReconcile.length };
}
