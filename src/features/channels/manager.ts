import "server-only";

import { and, eq, inArray, sql, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { bookings, bookingChannels } from "@/lib/db/schema/bookings";
import { villas as villasTable, projects } from "@/lib/db/schema/projects";
import {
  channelConnections,
  channelSyncLog,
  type ChannelName,
} from "@/lib/db/schema/channel-manager";
import { loadOccupancyFacts } from "@/features/availability/occupancy";
import {
  addDaysIso,
  baliDate,
  villaNights,
  type OccupancyReason,
} from "@/features/availability/villa-availability";

/**
 * Channel manager, read side: the villa × day grid, bookings that overlap across
 * channels, and the state of each connection. Every read filters by company.
 */

/** The channel list calls it "booking"; connections call it "booking_com". */
export function connectionChannel(key: string): ChannelName {
  return (key === "booking" ? "booking_com" : key) as ChannelName;
}

// ---------------------------------------------------------------------------
// Shared date helpers (UTC-anchored, ISO-day keyed)
// ---------------------------------------------------------------------------
function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function buildDateWindow(anchorIso: string, days: number): string[] {
  const base = new Date(`${anchorIso}T00:00:00.000Z`);
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(base);
    d.setUTCDate(base.getUTCDate() + i);
    out.push(isoDay(d));
  }
  return out;
}

/** Inclusive-start / exclusive-end overlap for [aIn,aOut) × [bIn,bOut). */
function rangesOverlap(aIn: string, aOut: string, bIn: string, bOut: string): boolean {
  return aIn < bOut && bIn < aOut;
}

// ---------------------------------------------------------------------------
// (a) ARI PUSH GRID  — villa × day, what WOULD be pushed
// ---------------------------------------------------------------------------
export interface AriGridCell {
  /** ISO day. */
  date: string;
  /** Free to sell, by the same rule every booking path uses. */
  available: boolean;
  reason: OccupancyReason | null;
  /** Nightly rate in MINOR units (bigint serialised as string for the wire). */
  rateMinor: string;
  currency: string;
}

export interface AriGridVilla {
  villaId: string;
  villaName: string;
  unitCode: string;
  /** Base nightly rate in MINOR units, derived from the villa ADR. */
  baseRateMinor: string;
  cells: AriGridCell[];
  /** Channel keys with an active connection for this villa. */
  connected: string[];
}

export interface AriGridData {
  dates: string[];
  villas: AriGridVilla[];
  /** Distinct OTA channel keys available as push targets. */
  channelKeys: { key: string; name: string }[];
  anchor: string;
}

export interface GetAriGridInput {
  /** Default 14, max 30. */
  days?: number;
  /** ISO anchor day; defaults to today in Bali. */
  anchor?: string;
}

/**
 * The grid shows each villa's free nights and its current nightly rate. The
 * price sent to a channel comes from the pricing rules.
 */
export async function getAriPushGrid(input: GetAriGridInput = {}): Promise<AriGridData> {
  const days = Math.max(1, Math.min(30, input.days ?? 14));
  const anchor = input.anchor ?? baliDate();
  const dates = buildDateWindow(anchor, days);

  const db = getDb();
  if (!db) {
    return { dates, villas: [], channelKeys: [], anchor };
  }

  // TENANCY: villas have no organization_id — scope via projects. The
  // downstream bookings / push reads inherit the boundary via villaIds.
  const organizationId = await requireOrgId();

  const villaRows = await db
    .select({
      id: villasTable.id,
      name: villasTable.name,
      unitCode: villasTable.unitCode,
      adr: villasTable.currentNightlyRateUsd,
    })
    .from(villasTable)
    .innerJoin(projects, eq(projects.id, villasTable.projectId))
    .where(
      and(
        sql`${villasTable.status} NOT IN ('archived', 'out_of_service')`,
        eq(projects.organizationId, organizationId),
      ),
    )
    .orderBy(villasTable.unitCode);

  if (villaRows.length === 0) {
    return { dates, villas: [], channelKeys: [], anchor };
  }
  const villaIds = villaRows.map((v) => v.id);

  const to = addDaysIso(dates[dates.length - 1], 1);
  const [factsByVilla, connections] = await Promise.all([
    loadOccupancyFacts(db, villaIds, dates[0], to),
    db
      .select({ villaId: channelConnections.villaId, channel: channelConnections.channel })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.organizationId, organizationId),
          eq(channelConnections.status, "active"),
        ),
      ),
  ]);
  const now = new Date();

  const villas: AriGridVilla[] = villaRows.map((v) => {
    const facts = factsByVilla.get(v.id);
    const nights = facts ? villaNights(facts, dates[0], to, { now }) : [];
    const adr = v.adr ? Number(v.adr) : 0;
    const baseRateMinor = BigInt(Math.round(adr * 100));
    // current_nightly_rate_usd is USD-denominated by column contract.
    const currency = "USD";
    return {
      villaId: v.id,
      villaName: v.name ?? v.unitCode,
      unitCode: v.unitCode,
      baseRateMinor: baseRateMinor.toString(),
      connected: connections.filter((c) => c.villaId === v.id).map((c) => c.channel),
      cells: nights.map((n) => ({
        date: n.date,
        available: n.available,
        reason: n.reason,
        rateMinor: baseRateMinor.toString(),
        currency,
      })),
    };
  });

  const chanRows = await db
    .select({ key: bookingChannels.key, name: bookingChannels.name })
    .from(bookingChannels)
    .where(and(eq(bookingChannels.type, "ota"), eq(bookingChannels.status, "active")))
    .orderBy(bookingChannels.name);

  return {
    dates,
    villas,
    channelKeys: chanRows.map((c) => ({ key: connectionChannel(c.key), name: c.name })),
    anchor,
  };
}

// ---------------------------------------------------------------------------
// (b) SYNC-CONFLICT / DOUBLE-BOOKING DETECTION
// ---------------------------------------------------------------------------
export interface ConflictBookingSide {
  bookingId: string;
  bookingCode: string;
  channelId: string | null;
  channelName: string;
  channelKey: string | null;
  status: string;
  checkIn: string;
  checkOut: string;
  grossAmountMinor: string;
  currency: string;
  createdAt: string;
}

export interface DoubleBookingConflict {
  /** Stable key: villaId + sorted booking ids. */
  conflictKey: string;
  villaId: string;
  villaName: string;
  unitCode: string;
  /** Inclusive ISO range of the overlapping nights. */
  overlapStart: string;
  overlapEnd: string;
  overlapNights: number;
  bookings: ConflictBookingSide[];
}

/**
 * Detect double-bookings: confirmed/tentative stays on the SAME villa whose
 * date ranges overlap AND that arrived via DIFFERENT channels (the classic
 * OTA sync race). Pure derivation over the real bookings table — closing a
 * loser's dates is the operator's job, surfaced by resolveDoubleBooking.
 */
export async function detectDoubleBookings(opts: { villaId?: string } = {}): Promise<
  DoubleBookingConflict[]
> {
  const db = getDb();
  if (!db) return [];

  // TENANCY: scope to caller org so cross-org bookings never surface; also
  // shrinks the scan to 0 rows for an empty tenant.
  const organizationId = await requireOrgId();
  const conds = [
    eq(bookings.organizationId, organizationId),
    inArray(bookings.status, ["confirmed", "checked_in", "tentative"]),
  ];
  if (opts.villaId) conds.push(eq(bookings.villaId, opts.villaId));

  const rows = await db
    .select({
      bookingId: bookings.id,
      bookingCode: bookings.bookingCode,
      villaId: bookings.villaId,
      villaName: villasTable.name,
      unitCode: villasTable.unitCode,
      channelId: bookings.channelId,
      channelName: bookingChannels.name,
      channelKey: bookingChannels.key,
      status: bookings.status,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      grossAmount: bookings.grossAmount,
      currency: bookings.currency,
      createdAt: bookings.createdAt,
    })
    .from(bookings)
    .innerJoin(villasTable, eq(villasTable.id, bookings.villaId))
    .leftJoin(bookingChannels, eq(bookingChannels.id, bookings.channelId))
    .where(and(...conds))
    .orderBy(bookings.villaId, bookings.checkIn);

  // Group by villa, then pairwise-scan for overlapping cross-channel stays.
  const byVilla = new Map<string, typeof rows>();
  for (const r of rows) {
    const arr = byVilla.get(r.villaId) ?? [];
    arr.push(r);
    byVilla.set(r.villaId, arr);
  }

  const conflicts: DoubleBookingConflict[] = [];
  for (const [, stays] of byVilla) {
    for (let i = 0; i < stays.length; i++) {
      for (let j = i + 1; j < stays.length; j++) {
        const a = stays[i];
        const b = stays[j];
        if (!rangesOverlap(a.checkIn, a.checkOut, b.checkIn, b.checkOut)) continue;
        // Only flag when the two stays came from DIFFERENT channels — same
        // channel overlaps are the operator's own deliberate edits.
        if (a.channelId && b.channelId && a.channelId === b.channelId) continue;

        const overlapStart = a.checkIn > b.checkIn ? a.checkIn : b.checkIn;
        const overlapEndExcl = a.checkOut < b.checkOut ? a.checkOut : b.checkOut;
        const nights = Math.max(
          0,
          Math.round(
            (Date.parse(`${overlapEndExcl}T00:00:00Z`) -
              Date.parse(`${overlapStart}T00:00:00Z`)) /
              86_400_000,
          ),
        );
        const overlapEndIncl = isoDay(
          new Date(Date.parse(`${overlapEndExcl}T00:00:00Z`) - 86_400_000),
        );
        const sides: ConflictBookingSide[] = [a, b].map((s) => ({
          bookingId: s.bookingId,
          bookingCode: s.bookingCode,
          channelId: s.channelId,
          channelName: s.channelName ?? "Direct / unassigned",
          channelKey: s.channelKey,
          status: s.status,
          checkIn: s.checkIn,
          checkOut: s.checkOut,
          grossAmountMinor: BigInt(
            Math.round(Number(s.grossAmount ?? 0) * 100),
          ).toString(),
          currency: s.currency,
          createdAt: s.createdAt.toISOString(),
        }));
        const ids = [a.bookingId, b.bookingId].sort();
        conflicts.push({
          conflictKey: `${a.villaId}:${ids[0]}:${ids[1]}`,
          villaId: a.villaId,
          villaName: a.villaName ?? a.unitCode,
          unitCode: a.unitCode,
          overlapStart,
          overlapEnd: overlapEndIncl,
          overlapNights: nights,
          bookings: sides,
        });
      }
    }
  }

  // Newest overlap first.
  conflicts.sort((x, y) => (y.overlapStart < x.overlapStart ? -1 : 1));
  return conflicts;
}

// ---------------------------------------------------------------------------
// (c) PER-CONNECTION SYNC-HEALTH + RETRY SURFACE
// ---------------------------------------------------------------------------
export interface ConnectionSyncHealth {
  connectionId: string;
  villaId: string | null;
  villaName: string | null;
  unitCode: string | null;
  channel: ChannelName;
  status: string;
  lastInventorySyncAt: string | null;
  lastInventorySyncStatus: string | null;
  lastInventorySyncError: string | null;
  lastReservationSyncAt: string | null;
  lastReservationSyncStatus: string | null;
  lastReservationSyncError: string | null;
  /** Failed/partial sync attempts in the recent log window. */
  recentFailures: number;
  /** Health tone derived from status + recent failures. */
  health: "ok" | "warn" | "down";
}

/**
 * Per-connection sync health for the dashboard surface. Joins villa for the
 * label and counts recent failed/partial attempts in channel_sync_log so the
 * operator sees which connections need a retry.
 */
export async function listConnectionSyncHealth(): Promise<ConnectionSyncHealth[]> {
  const db = getDb();
  if (!db) return [];

  // TENANCY: channel_connections carries organization_id — scope so the
  // sync-health surface never lists another org's connections.
  const organizationId = await requireOrgId();

  const conns = await db
    .select({
      id: channelConnections.id,
      villaId: channelConnections.villaId,
      villaName: villasTable.name,
      unitCode: villasTable.unitCode,
      channel: channelConnections.channel,
      status: channelConnections.status,
      lastInventorySyncAt: channelConnections.lastInventorySyncAt,
      lastInventorySyncStatus: channelConnections.lastInventorySyncStatus,
      lastInventorySyncError: channelConnections.lastInventorySyncError,
      lastReservationSyncAt: channelConnections.lastReservationSyncAt,
      lastReservationSyncStatus: channelConnections.lastReservationSyncStatus,
      lastReservationSyncError: channelConnections.lastReservationSyncError,
    })
    .from(channelConnections)
    .leftJoin(villasTable, eq(villasTable.id, channelConnections.villaId))
    .where(
      and(
        eq(channelConnections.organizationId, organizationId),
        sql`${channelConnections.status} <> 'archived'`,
        // Direct connections have their own status screen; a retry here would not reach them.
        isNull(channelConnections.transportAccountId),
      ),
    )
    .orderBy(channelConnections.channel);

  if (conns.length === 0) return [];

  const failureRows = await db
    .select({
      connectionId: channelSyncLog.channelConnectionId,
      n: sql<number>`count(*)::int`,
    })
    .from(channelSyncLog)
    .where(
      and(
        eq(channelSyncLog.organizationId, organizationId),
        inArray(
          channelSyncLog.channelConnectionId,
          conns.map((c) => c.id),
        ),
        inArray(channelSyncLog.status, ["failed", "partial"]),
        sql`${channelSyncLog.triggeredAt} > now() - interval '7 days'`,
      ),
    )
    .groupBy(channelSyncLog.channelConnectionId);
  const failuresById = new Map(failureRows.map((r) => [r.connectionId, r.n]));

  return conns.map((c) => {
    const recentFailures = failuresById.get(c.id) ?? 0;
    const broken =
      c.status === "error" ||
      c.lastInventorySyncStatus === "failed" ||
      c.lastReservationSyncStatus === "failed";
    const health: ConnectionSyncHealth["health"] = broken
      ? "down"
      : recentFailures > 0 || c.status === "paused"
        ? "warn"
        : "ok";
    return {
      connectionId: c.id,
      villaId: c.villaId,
      villaName: c.villaName,
      unitCode: c.unitCode,
      channel: c.channel as ChannelName,
      status: c.status,
      lastInventorySyncAt: c.lastInventorySyncAt?.toISOString() ?? null,
      lastInventorySyncStatus: c.lastInventorySyncStatus,
      lastInventorySyncError: c.lastInventorySyncError,
      lastReservationSyncAt: c.lastReservationSyncAt?.toISOString() ?? null,
      lastReservationSyncStatus: c.lastReservationSyncStatus,
      lastReservationSyncError: c.lastReservationSyncError,
      recentFailures,
      health,
    };
  });
}
