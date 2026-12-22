import "server-only";

import {
  findVillaConflicts,
  unavailableMessage,
  unavailableReason,
  withVillaLock,
} from "@/features/availability/occupancy";
import { differenceInCalendarDays } from "date-fns";
import { and, desc, eq, gt, isNull, lt, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  bookingConflicts,
  channelCalendarEvents,
  channelCalendarFeeds,
} from "@/lib/db/schema/integrations";
import { bookings } from "@/lib/db/schema/bookings";
import { villaCalendarBlocks } from "@/lib/db/schema/availability";
import { villas, projects } from "@/lib/db/schema/projects";
import { assertPublicUrl } from "@/lib/net/safe-url";
import { bookingDatesToBlockRange } from "@/features/availability/calendar";
import { syncBookingCalendarBlock } from "@/features/availability/services";
import { runBookingAutomationForBooking } from "@/features/booking-automation/services";
import { detectBookingConflicts } from "./services";
import { parseIcsCalendar, type IcsRawEvent } from "./ical";
import { externalBookingCode, isUniqueViolation } from "./external-booking-code";
import {
  classifyParsedFeed,
  eventShouldBlock,
  isOwnExportUid,
} from "./sync-policy";

/**
 * CHANNEL-MANAGER-W1 — the iCal sync engine.
 *
 * Lives in a `server-only` module (not the "use server" actions file) so the
 * unauthenticated internals — sync a feed by id, materialise an event — are
 * not exposed as callable server actions. The tenant-facing actions in
 * `actions.ts` org-check and then call in here; the cron calls in directly.
 *
 * Every imported event that still holds dates is mirrored into
 * `villa_calendar_blocks` (block_type `channel_hold`, source_type
 * `channel_calendar_event`), so availability checks, the direct-booking site
 * and the calendar all see OTA reservations — before this they only saw
 * bookings, and an Airbnb reservation never blocked a direct sale.
 */

export const CHANNEL_EVENT_BLOCK_SOURCE = "channel_calendar_event";

export interface SyncFeedResult {
  feedId: string;
  fetched: number;
  inserted: number;
  updated: number;
  cancelled: number;
  conflicts: number;
  /** Non-fatal parse warnings (some VEVENTs were skipped). */
  warning?: string;
  error?: string;
}

const MAX_REDIRECTS = 3;

/**
 * GET an iCal URL following at most 3 redirects, re-running the SSRF guard on
 * every hop (OTA / Google calendar export links commonly redirect; plain
 * `redirect: "error"` made such feeds permanently fail).
 */
export async function fetchIcsText(rawUrl: string): Promise<string> {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(current);
    const res = await fetch(current, {
      cache: "no-store",
      headers: {
        "User-Agent": "Arconique-Management-OS/0.1",
        Accept: "text/calendar, text/plain;q=0.9, */*;q=0.5",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new Error(`HTTP ${res.status} without Location`);
      current = new URL(location, current).toString();
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  }
  throw new Error(`Too many redirects (>${MAX_REDIRECTS})`);
}

function emptyResult(feedId: string, error?: string): SyncFeedResult {
  return { feedId, fetched: 0, inserted: 0, updated: 0, cancelled: 0, conflicts: 0, error };
}

/**
 * Fetch a single feed and process its VEVENTs. Side-effects: upsert
 * `channel_calendar_events`, cancel events that vanished, mirror blocks,
 * detect conflicts, update the feed's sync metadata. Never throws for
 * fetch / parse problems — they come back in `error`.
 */
export async function syncCalendarFeed(feedId: string): Promise<SyncFeedResult> {
  const db = getDb();
  if (!db) return emptyResult(feedId, "DB not configured");

  const [feed] = await db
    .select()
    .from(channelCalendarFeeds)
    .where(eq(channelCalendarFeeds.id, feedId))
    .limit(1);
  if (!feed) return emptyResult(feedId, "feed not found");
  if (feed.status === "archived") return emptyResult(feedId, "feed archived");

  const now = new Date();
  const markError = async (message: string) => {
    await db
      .update(channelCalendarFeeds)
      .set({
        status: "error",
        lastSyncedAt: now,
        lastErrorAt: now,
        lastError: message.slice(0, 500),
        updatedAt: now,
      })
      .where(eq(channelCalendarFeeds.id, feed.id));
  };

  let icsText: string;
  try {
    icsText = await fetchIcsText(feed.feedUrl);
  } catch (e) {
    const message = e instanceof Error ? e.message : "fetch failed";
    await markError(message);
    return emptyResult(feedId, message);
  }

  const parsed = parseIcsCalendar(icsText);
  // Drop our own exported events echoed back by an OTA (loop guard).
  const events = parsed.events.filter((ev) => !isOwnExportUid(ev.uid));
  const verdict = classifyParsedFeed({
    looksLikeCalendar: /BEGIN:VCALENDAR/i.test(icsText),
    eventCount: parsed.events.length,
    errorCount: parsed.errors.length,
  });
  if (verdict.outcome === "error") {
    const message = /BEGIN:VCALENDAR/i.test(icsText)
      ? `No readable events: ${parsed.errors
          .map((e) => e.reason)
          .slice(0, 3)
          .join("; ")}`
      : "Response is not an iCalendar feed (check the export URL)";
    await markError(message);
    return emptyResult(feedId, message);
  }

  const seenUids = new Set<string>();
  let inserted = 0;
  let updated = 0;
  let conflicts = 0;

  for (const ev of events) {
    seenUids.add(ev.uid);
    const result = await upsertEventForFeed(feed, ev);
    if (result === "inserted") inserted++;
    if (result === "updated") updated++;
    if (result === "conflict") conflicts++;
  }

  // Cancel events that vanished from the feed (also when the feed is now empty).
  let cancelled = 0;
  if (verdict.cancelVanished) {
    const existing = await db
      .select({
        id: channelCalendarEvents.id,
        externalUid: channelCalendarEvents.externalUid,
      })
      .from(channelCalendarEvents)
      .where(
        and(
          eq(channelCalendarEvents.feedId, feed.id),
          ne(channelCalendarEvents.status, "cancelled"),
        ),
      );
    for (const row of existing) {
      if (seenUids.has(row.externalUid)) continue;
      await db
        .update(channelCalendarEvents)
        .set({ status: "cancelled", updatedAt: now })
        .where(eq(channelCalendarEvents.id, row.id));
      await reconcileEventBlock(row.id);
      cancelled++;
    }
  }

  const warning =
    parsed.errors.length > 0
      ? `${parsed.errors.length} event(s) skipped: ${parsed.errors
          .map((e) => `${e.reason}${e.near ? ` (${e.near})` : ""}`)
          .join("; ")}`.slice(0, 500)
      : undefined;

  await db
    .update(channelCalendarFeeds)
    .set({
      status: feed.status === "paused" ? "paused" : "active",
      lastSyncedAt: now,
      lastSuccessAt: now,
      lastErrorAt: warning ? now : feed.lastErrorAt,
      lastError: warning ?? null,
      updatedAt: now,
    })
    .where(eq(channelCalendarFeeds.id, feed.id));

  return {
    feedId: feed.id,
    fetched: events.length,
    inserted,
    updated,
    cancelled,
    conflicts,
    warning,
  };
}

type FeedRow = typeof channelCalendarFeeds.$inferSelect;

async function upsertEventForFeed(
  feed: FeedRow,
  ev: IcsRawEvent,
): Promise<"inserted" | "updated" | "conflict"> {
  const db = getDb();
  if (!db) return "updated";
  const now = new Date();

  const [existing] = await db
    .select()
    .from(channelCalendarEvents)
    .where(
      and(
        eq(channelCalendarEvents.feedId, feed.id),
        eq(channelCalendarEvents.externalUid, ev.uid),
      ),
    )
    .limit(1);

  if (existing) {
    const datesChanged =
      existing.checkIn !== ev.dtStart || existing.checkOut !== ev.dtEnd;
    const reactivated = existing.status === "cancelled";
    await db
      .update(channelCalendarEvents)
      .set({
        externalSummary: ev.summary ?? null,
        externalDescription: ev.description ?? null,
        externalLocation: ev.location ?? null,
        checkIn: ev.dtStart,
        checkOut: ev.dtEnd,
        rawIcs: ev.raw,
        lastSeenAt: now,
        updatedAt: now,
        status: reactivated ? "active" : existing.status,
      })
      .where(eq(channelCalendarEvents.id, existing.id));
    await reconcileEventBlock(existing.id);
    if (datesChanged || reactivated) {
      const hit = await scoreConflict(existing.id, feed, ev, existing.bookingId);
      return hit ? "conflict" : "updated";
    }
    return "updated";
  }

  const [inserted] = await db
    .insert(channelCalendarEvents)
    .values({
      organizationId: feed.organizationId,
      feedId: feed.id,
      externalUid: ev.uid,
      externalSummary: ev.summary ?? null,
      externalDescription: ev.description ?? null,
      externalLocation: ev.location ?? null,
      checkIn: ev.dtStart,
      checkOut: ev.dtEnd,
      rawIcs: ev.raw,
      status: "active",
    })
    .returning({ id: channelCalendarEvents.id });

  await reconcileEventBlock(inserted.id);
  const conflict = await scoreConflict(inserted.id, feed, ev, null);
  return conflict ? "conflict" : "inserted";
}

/**
 * Flag an imported event that overlaps (a) a booking — excluding the booking
 * the event itself was materialised into — or (b) an active event from a
 * DIFFERENT feed of the same villa: two channels sold the same nights, a real
 * double booking (severity critical).
 */
async function scoreConflict(
  eventId: string,
  feed: FeedRow,
  ev: IcsRawEvent,
  ownBookingId: string | null,
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;

  const bookingOverlaps = await detectBookingConflicts(
    feed.villaId,
    ev.dtStart,
    ev.dtEnd,
    ownBookingId ?? undefined,
  );

  const crossChannel = await db
    .select({
      id: channelCalendarEvents.id,
      checkIn: channelCalendarEvents.checkIn,
      checkOut: channelCalendarEvents.checkOut,
      feedName: channelCalendarFeeds.feedName,
    })
    .from(channelCalendarEvents)
    .innerJoin(
      channelCalendarFeeds,
      eq(channelCalendarFeeds.id, channelCalendarEvents.feedId),
    )
    .where(
      and(
        eq(channelCalendarFeeds.villaId, feed.villaId),
        ne(channelCalendarFeeds.id, feed.id),
        ne(channelCalendarFeeds.status, "archived"),
        eq(channelCalendarEvents.status, "active"),
        // A sibling already turned into a booking is caught by (a).
        isNull(channelCalendarEvents.bookingId),
        lt(channelCalendarEvents.checkIn, ev.dtEnd),
        gt(channelCalendarEvents.checkOut, ev.dtStart),
      ),
    )
    .limit(1);

  if (bookingOverlaps.length === 0 && crossChannel.length === 0) {
    await db
      .update(channelCalendarEvents)
      .set({ conflictStatus: "none", conflictNotes: null })
      .where(eq(channelCalendarEvents.id, eventId));
    return false;
  }

  const booking = bookingOverlaps[0];
  const sibling = crossChannel[0];
  const notes = booking
    ? `Overlaps booking ${booking.bookingCode} (${booking.checkIn} → ${booking.checkOut})`
    : `Overlaps ${sibling!.feedName} reservation (${sibling!.checkIn} → ${sibling!.checkOut}) — possible double booking across channels`;

  await db
    .update(channelCalendarEvents)
    .set({ conflictStatus: "overlap", conflictNotes: notes })
    .where(eq(channelCalendarEvents.id, eventId));

  // One open conflict row per event.
  const [existingConflict] = await db
    .select({ id: bookingConflicts.id })
    .from(bookingConflicts)
    .where(
      and(
        eq(bookingConflicts.calendarEventId, eventId),
        eq(bookingConflicts.status, "open"),
      ),
    )
    .limit(1);
  if (!existingConflict) {
    await db.insert(bookingConflicts).values({
      organizationId: feed.organizationId,
      villaId: feed.villaId,
      bookingId: booking?.id ?? null,
      calendarEventId: eventId,
      conflictType: "overlap",
      severity: booking ? "warning" : "critical",
      description: booking
        ? `Calendar event "${ev.summary ?? ev.uid}" (${ev.dtStart} → ${ev.dtEnd}) overlaps existing booking ${booking.bookingCode}.`
        : `"${feed.feedName}" reservation ${ev.dtStart} → ${ev.dtEnd} overlaps a ${sibling!.feedName} reservation (${sibling!.checkIn} → ${sibling!.checkOut}). Two channels may have sold the same nights.`,
    });
  }
  return true;
}

/**
 * Make the villa_calendar_blocks mirror of one imported event match the event
 * (idempotent): create / update an active `channel_hold` block while the event
 * holds dates, cancel it otherwise.
 */
export async function reconcileEventBlock(eventId: string): Promise<void> {
  const db = getDb();
  if (!db) return;

  const [row] = await db
    .select({
      id: channelCalendarEvents.id,
      status: channelCalendarEvents.status,
      bookingId: channelCalendarEvents.bookingId,
      checkIn: channelCalendarEvents.checkIn,
      checkOut: channelCalendarEvents.checkOut,
      summary: channelCalendarEvents.externalSummary,
      eventOrg: channelCalendarEvents.organizationId,
      feedStatus: channelCalendarFeeds.status,
      feedName: channelCalendarFeeds.feedName,
      feedOrg: channelCalendarFeeds.organizationId,
      villaId: channelCalendarFeeds.villaId,
    })
    .from(channelCalendarEvents)
    .innerJoin(
      channelCalendarFeeds,
      eq(channelCalendarFeeds.id, channelCalendarEvents.feedId),
    )
    .where(eq(channelCalendarEvents.id, eventId))
    .limit(1);
  if (!row) return;

  const [existing] = await db
    .select({ id: villaCalendarBlocks.id, status: villaCalendarBlocks.status })
    .from(villaCalendarBlocks)
    .where(
      and(
        eq(villaCalendarBlocks.sourceType, CHANNEL_EVENT_BLOCK_SOURCE),
        eq(villaCalendarBlocks.sourceId, row.id),
        eq(villaCalendarBlocks.status, "active"),
      ),
    )
    .orderBy(desc(villaCalendarBlocks.createdAt))
    .limit(1);

  const shouldBlock = eventShouldBlock({
    eventStatus: row.status,
    bookingId: row.bookingId,
    feedStatus: row.feedStatus,
    checkIn: String(row.checkIn),
    checkOut: String(row.checkOut),
  });

  if (!shouldBlock) {
    if (existing) {
      await db
        .update(villaCalendarBlocks)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(villaCalendarBlocks.id, existing.id));
    }
    return;
  }

  const { startsAt, endsAt } = bookingDatesToBlockRange(
    String(row.checkIn),
    String(row.checkOut),
  );
  const title = `${row.feedName}: ${row.summary?.trim() || "Reserved"}`.slice(0, 200);

  if (existing) {
    await db
      .update(villaCalendarBlocks)
      .set({ villaId: row.villaId, startsAt, endsAt, title, updatedAt: new Date() })
      .where(eq(villaCalendarBlocks.id, existing.id));
    return;
  }

  const [villaRow] = await db
    .select({ projectId: villas.projectId })
    .from(villas)
    .where(eq(villas.id, row.villaId))
    .limit(1);

  try {
    await db.insert(villaCalendarBlocks).values({
      organizationId: row.feedOrg ?? row.eventOrg,
      villaId: row.villaId,
      projectId: villaRow?.projectId ?? null,
      blockType: "channel_hold",
      sourceType: CHANNEL_EVENT_BLOCK_SOURCE,
      sourceId: row.id,
      startsAt,
      endsAt,
      title,
      description: "Imported from a channel calendar feed (iCal).",
      status: "active",
      ownerVisible: false,
      guestVisible: false,
    });
  } catch (err) {
    // A concurrent sync created it first (partial unique source index) — fine.
    if (!isUniqueViolation(err)) throw err;
  }
}

/** Reconcile the blocks of every event of a feed (archive / resume). */
export async function reconcileFeedBlocks(feedId: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  const rows = await db
    .select({ id: channelCalendarEvents.id })
    .from(channelCalendarEvents)
    .where(eq(channelCalendarEvents.feedId, feedId));
  for (const r of rows) await reconcileEventBlock(r.id);
}

// -----------------------------------------------------------------------------
// Materialise an event as a booking
// -----------------------------------------------------------------------------

export async function materialiseCalendarEventAsBooking(
  eventId: string,
): Promise<{ bookingId?: string; error?: string }> {
  const db = getDb();
  if (!db) return { error: "Database is not configured." };

  const [ev] = await db
    .select()
    .from(channelCalendarEvents)
    .where(eq(channelCalendarEvents.id, eventId))
    .limit(1);
  if (!ev) return { error: "Calendar event not found." };
  if (ev.bookingId) return { bookingId: ev.bookingId };

  const [feed] = await db
    .select()
    .from(channelCalendarFeeds)
    .where(eq(channelCalendarFeeds.id, ev.feedId))
    .limit(1);
  if (!feed) return { error: "Source feed missing." };

  const [villa] = await db
    .select()
    .from(villas)
    .where(eq(villas.id, feed.villaId))
    .limit(1);
  if (!villa) return { error: "Villa missing." };

  // Org for the materialised booking. The feed carries it (backfilled),
  // but the column is nullable — fall back to the villa's project org.
  let organizationId = feed.organizationId;
  if (!organizationId) {
    const [proj] = await db
      .select({ organizationId: projects.organizationId })
      .from(projects)
      .where(eq(projects.id, villa.projectId))
      .limit(1);
    organizationId = proj?.organizationId ?? null;
  }
  if (!organizationId) return { error: "Cannot resolve organization for feed." };

  // De-dup by source_reference.
  const [existing] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(
        eq(bookings.villaId, feed.villaId),
        eq(bookings.sourceReference, ev.externalUid),
      ),
    )
    .limit(1);

  let bookingId: string;
  if (existing) {
    bookingId = existing.id;
  } else {
    const nights = Math.max(
      1,
      differenceInCalendarDays(new Date(ev.checkOut), new Date(ev.checkIn)),
    );
    const bookingCode = externalBookingCode(feed.id, ev.externalUid);
    let inserted: { id: string } | undefined;
    try {
      const saved = await withVillaLock(feed.villaId, async (tx) => {
        // A second click that waited here finds the booking the first one made.
        const [made] = await tx
          .select({ id: bookings.id })
          .from(bookings)
          .where(
            and(
              eq(bookings.villaId, feed.villaId),
              eq(bookings.sourceReference, ev.externalUid),
            ),
          )
          .limit(1);
        if (made) return made;
        const [conflict] = await findVillaConflicts(tx, {
          villaId: feed.villaId,
          from: ev.checkIn,
          to: ev.checkOut,
          // The event already holds these nights through its own block.
          exclude: { blockSourceId: ev.id },
        });
        if (conflict) return { refused: unavailableMessage(unavailableReason(conflict)) };
        const [row] = await tx
          .insert(bookings)
          .values({
            organizationId,
            villaId: feed.villaId,
            channelId: feed.bookingChannelId,
            guestId: null,
            bookingCode,
            sourceReference: ev.externalUid,
            status: "confirmed",
            checkIn: ev.checkIn,
            checkOut: ev.checkOut,
            nights,
            currency: "USD",
            // Channel iCal feeds rarely include money. Leave amounts at zero —
            // we never invent financial values.
            grossAmount: "0",
            cleaningFeeAmount: "0",
            channelFeeAmount: "0",
            paymentFeeAmount: "0",
            netExpectedAmount: "0",
            notes: ev.externalSummary
              ? `Imported from calendar feed: ${ev.externalSummary}`
              : `Imported from calendar feed (${feed.feedName})`,
          })
          .returning({ id: bookings.id });
        return row;
      });
      if (saved && "refused" in saved) return { error: saved.refused };
      inserted = saved;
    } catch (err) {
      // PROD-5 — a concurrent click (or a legacy row) already holds this code:
      // link to that booking instead of crashing the page.
      if (!isUniqueViolation(err)) throw err;
      const [dupe] = await db
        .select({ id: bookings.id, villaId: bookings.villaId })
        .from(bookings)
        .where(
          and(
            eq(bookings.bookingCode, bookingCode),
            eq(bookings.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!dupe || dupe.villaId !== feed.villaId) {
        return { error: "A booking with this reference already exists." };
      }
      inserted = dupe;
    }
    if (!inserted) return { error: "Booking could not be created." };
    bookingId = inserted.id;
  }

  await db
    .update(channelCalendarEvents)
    .set({ bookingId, updatedAt: new Date() })
    .where(eq(channelCalendarEvents.id, ev.id));

  // The booking now holds the dates through its own `guest_booking` block;
  // release the channel_hold so the nights are not blocked twice.
  await syncBookingCalendarBlock(bookingId, null);
  await reconcileEventBlock(ev.id);

  // Trigger booking automation (idempotent — already-run rules are skipped).
  try {
    await runBookingAutomationForBooking(bookingId);
  } catch (e) {
    // Automation failures are non-fatal — log and continue.
    console.error("booking automation failed", e);
  }

  return { bookingId };
}
