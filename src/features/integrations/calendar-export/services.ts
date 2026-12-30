import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, type DB } from "@/lib/db/client";
import { loadOccupancyFacts } from "@/features/availability/occupancy";
import { addDaysIso, baliDate, occupiedRanges, turnoverBufferNights } from "@/features/availability/villa-availability";
import {
  channelCalendarEvents,
  channelCalendarFeeds,
  villaIcalExportTokens,
} from "@/lib/db/schema/integrations";
import { excludedFeedTypesFor } from "@/features/integrations/calendar-sync/sync-policy";
import { villas, projects } from "@/lib/db/schema/projects";
import { villaCalendarBlocks } from "@/lib/db/schema/availability";
import { requireOrgId } from "@/features/auth/require-org";
import { hashFeedToken } from "./token";
import { buildAvailabilityIcs, type IcsAllDayEvent } from "./ics";

/**
 * ICAL-EXPORT-1 — server reads for the outbound availability feed.
 *
 * The public route authenticates by capability token (SHA-256 hash lookup —
 * no session), then serves everything that takes nights of the villa, by the rule
 * of `availability/villa-availability.ts`: one villa, one answer. Stays imported
 * from OTHER platforms are in it, so a Booking.com reservation blocks Airbnb and
 * vice versa. `?exclude=airbnb|booking|vrbo` leaves out the asking platform's own
 * stays; our own events echoed back are never imported, so never re-sent.
 * PRIVACY: summaries are generic ("Reserved"/"Blocked") — never guest names.
 *
 * TENANCY: the token row carries organization_id; every downstream read is
 * scoped to it AND to the token's villa, so one villa's feed can never leak
 * another villa's (or another org's) calendar.
 */

/** Platforms open their calendars up to two years ahead. */
const EXPORT_NIGHTS = 730;

export interface ExportFeedCalendar {
  icsBody: string;
  villaCode: string;
}

export async function loadIcsCalendarByToken(
  rawToken: string,
  now: Date = new Date(),
  opts: { excludeChannel?: string | null } = {},
): Promise<ExportFeedCalendar | null> {
  const db = getDb();
  if (!db) return null;
  // Defensive shape check before hashing (43-char base64url).
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(rawToken)) return null;

  const tokenHash = hashFeedToken(rawToken);
  const [row] = await db
    .select({
      id: villaIcalExportTokens.id,
      villaId: villaIcalExportTokens.villaId,
      organizationId: villaIcalExportTokens.organizationId,
    })
    .from(villaIcalExportTokens)
    .where(
      and(
        eq(villaIcalExportTokens.tokenHash, tokenHash),
        eq(villaIcalExportTokens.isActive, true),
      ),
    )
    .limit(1);
  if (!row) return null;

  // Resolve villa (scoped through project → org, the villas tenancy anchor).
  const [villa] = await db
    .select({ id: villas.id, unitCode: villas.unitCode, name: villas.name })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(
      and(
        eq(villas.id, row.villaId),
        eq(projects.organizationId, row.organizationId),
      ),
    )
    .limit(1);
  if (!villa) return null;

  const today = baliDate(now);

  // The same rule as the calendar and the direct channels, so a platform never
  // sees a night as free that is taken here: bookings not confirmed yet, live
  // holds, owner stays, and nights needed for cleaning included.
  const to = addDaysIso(today, EXPORT_NIGHTS);
  const facts = (await loadOccupancyFacts(db, [row.villaId], today, to)).get(row.villaId);
  if (!facts) return null;
  const own = await staysOfChannel(db, row, opts.excludeChannel);
  const buffer = turnoverBufferNights(facts.turnover);
  const events: IcsAllDayEvent[] = occupiedRanges(facts, { now })
    .filter((r) => !own.has(r.sourceId!) && r.to > today)
    .map((r) => {
      const stay = r.source !== "block";
      return {
        uid: `${r.source}-${r.sourceId}`,
        startDate: stay ? addDaysIso(r.from, -buffer) : r.from,
        endDateExclusive: stay ? addDaysIso(r.to, buffer) : r.to,
        summary: stay || r.reason === "channel_hold" ? "Reserved" : "Blocked (unavailable)",
      };
    });

  const icsBody = buildAvailabilityIcs({
    calendarName: `${villa.unitCode} · Arconique availability`,
    events,
    now,
  });

  // Best-effort access stats — never block the feed on this write.
  db.update(villaIcalExportTokens)
    .set({
      lastAccessedAt: now,
      accessCount: sql`${villaIcalExportTokens.accessCount} + 1`,
    })
    .where(eq(villaIcalExportTokens.id, row.id))
    .catch(() => {});

  return { icsBody, villaCode: villa.unitCode };
}

/**
 * Blocks and bookings that came from the platform that is asking. It knows them
 * already, and sent back to it they would keep nights closed after a guest cancels.
 */
async function staysOfChannel(
  db: DB,
  token: { villaId: string; organizationId: string },
  channel: string | null | undefined,
): Promise<Set<string>> {
  const feedTypes = excludedFeedTypesFor(channel);
  if (feedTypes.length === 0) return new Set();
  const rows = await db
    .select({ blockId: villaCalendarBlocks.id, bookingId: channelCalendarEvents.bookingId })
    .from(channelCalendarEvents)
    .innerJoin(channelCalendarFeeds, eq(channelCalendarFeeds.id, channelCalendarEvents.feedId))
    .leftJoin(
      villaCalendarBlocks,
      and(
        eq(villaCalendarBlocks.sourceType, "channel_calendar_event"),
        eq(villaCalendarBlocks.sourceId, channelCalendarEvents.id),
        eq(villaCalendarBlocks.status, "active"),
      ),
    )
    .where(
      and(
        eq(channelCalendarFeeds.villaId, token.villaId),
        eq(channelCalendarFeeds.organizationId, token.organizationId),
        inArray(channelCalendarFeeds.feedType, feedTypes),
        eq(channelCalendarEvents.status, "active"),
      ),
    );
  return new Set(rows.flatMap((r) => [r.blockId, r.bookingId]).filter((id): id is string => id !== null));
}

/** Feed status per villa for the management UI (org-scoped). */
export interface VillaFeedStatus {
  villaId: string;
  villaLabel: string;
  tokenPrefix: string | null;
  createdAt: Date | null;
  lastAccessedAt: Date | null;
  accessCount: number;
}

export async function listIcalExportFeeds(): Promise<VillaFeedStatus[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();

  const villaRows = await db
    .select({
      id: villas.id,
      unitCode: villas.unitCode,
      name: villas.name,
      projectName: projects.name,
    })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(villas.unitCode);

  const tokenRows = await db
    .select()
    .from(villaIcalExportTokens)
    .where(
      and(
        eq(villaIcalExportTokens.organizationId, organizationId),
        eq(villaIcalExportTokens.isActive, true),
      ),
    )
    .orderBy(desc(villaIcalExportTokens.createdAt));

  const byVilla = new Map(tokenRows.map((t) => [t.villaId, t]));
  return villaRows.map((v) => {
    const t = byVilla.get(v.id);
    return {
      villaId: v.id,
      villaLabel: `${v.unitCode}${v.projectName ? ` · ${v.projectName}` : ""}`,
      tokenPrefix: t?.tokenPrefix ?? null,
      createdAt: t?.createdAt ?? null,
      lastAccessedAt: t?.lastAccessedAt ?? null,
      accessCount: t?.accessCount ?? 0,
    };
  });
}
