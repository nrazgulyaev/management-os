import "server-only";

import {
  findVillaConflicts,
  unavailableMessage,
  unavailableReason,
  withVillaLock,
  type DbExecutor,
} from "@/features/availability/occupancy";
import { differenceInCalendarDays } from "date-fns";
import { and, desc, eq, gt, inArray, isNull, lt, ne } from "drizzle-orm";
import { getDb, requireDb } from "@/lib/db/client";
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
import { resyncBookingCalendarBlock, syncBookingCalendarBlock } from "@/features/availability/services";
import { runBookingAutomationForBooking } from "@/features/booking-automation/services";
import { baliDate } from "@/features/availability/villa-availability";
import { recordAuditEvent } from "@/features/audit/services";
import { moveTasks } from "@/features/bookings/move";
import { queueNotification } from "@/features/notifications/services";
import { logger } from "@/lib/observability/logger";
import { detectBookingConflicts } from "./services";
import { parseIcsCalendar, type IcsRawEvent } from "./ical";
import { externalBookingCode, isUniqueViolation } from "./external-booking-code";
import {
  classifyParsedFeed,
  eventShouldBlock,
  hasVanished,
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
export async function fetchIcsText(rawUrl: string, timeoutMs = 15_000): Promise<string> {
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
      signal: AbortSignal.timeout(timeoutMs),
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
export async function syncCalendarFeed(feedId: string, timeoutMs?: number): Promise<SyncFeedResult> {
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
    icsText = await fetchIcsText(feed.feedUrl, timeoutMs);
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

  const known = new Map(
    (
      await db
        .select()
        .from(channelCalendarEvents)
        .where(eq(channelCalendarEvents.feedId, feed.id))
    ).map((e) => [e.externalUid, e]),
  );
  const seenUids = new Set<string>();
  const same: string[] = [];
  let inserted = 0;
  let updated = 0;
  let conflicts = 0;

  for (const ev of events) {
    if (seenUids.has(ev.uid)) continue;
    seenUids.add(ev.uid);
    const old = known.get(ev.uid);
    // Most stays are the same as five minutes ago: one write for all of them.
    if (
      old &&
      old.status !== "cancelled" &&
      old.checkIn === ev.dtStart &&
      old.checkOut === ev.dtEnd &&
      old.externalSummary === (ev.summary ?? null) &&
      old.externalDescription === (ev.description ?? null) &&
      old.externalLocation === (ev.location ?? null)
    ) {
      same.push(old.id);
      continue;
    }
    const result = await upsertEventForFeed(feed, ev, now);
    if (result === "inserted") inserted++;
    if (result === "updated") updated++;
    if (result === "conflict") conflicts++;
  }
  if (same.length > 0) {
    await db
      .update(channelCalendarEvents)
      .set({ lastSeenAt: now })
      .where(inArray(channelCalendarEvents.id, same));
  }

  // Cancel events that vanished from the feed (also when the feed is now empty).
  let cancelled = 0;
  if (verdict.cancelVanished) {
    for (const row of known.values()) {
      if (row.status === "cancelled" || seenUids.has(row.externalUid)) continue;
      if (!hasVanished(row.lastSeenAt, feed.lastSuccessAt, now)) continue;
      await db
        .update(channelCalendarEvents)
        .set({ status: "cancelled", conflictStatus: "none", conflictNotes: null, updatedAt: now })
        .where(eq(channelCalendarEvents.id, row.id));
      await closeConflicts(db, row.id);
      await reconcileEventBlock(row.id);
      await reportBookingLeftBehind(feed, row);
      cancelled++;
    }
  }
  await settleFeed(feed, [...seenUids]);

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
type EventRow = typeof channelCalendarEvents.$inferSelect;
type Stay = Pick<EventRow, "externalUid" | "externalSummary" | "checkIn" | "checkOut">;

/**
 * Write one new or changed stay. Under the villa lock: a booking made here at the
 * same moment either sees the closed nights, or is seen by the conflict check.
 */
async function upsertEventForFeed(
  feed: FeedRow,
  ev: IcsRawEvent,
  now: Date,
): Promise<"inserted" | "updated" | "conflict"> {
  const done = await withVillaLock(feed.villaId, async (tx) => {
    const values = {
      externalSummary: ev.summary ?? null,
      externalDescription: ev.description ?? null,
      externalLocation: ev.location ?? null,
      checkIn: ev.dtStart,
      checkOut: ev.dtEnd,
      rawIcs: ev.raw,
      lastSeenAt: now,
    };
    // Read again inside the lock: another run of the same feed may have written it.
    const [existing] = await tx
      .select()
      .from(channelCalendarEvents)
      .where(
        and(
          eq(channelCalendarEvents.feedId, feed.id),
          eq(channelCalendarEvents.externalUid, ev.uid),
        ),
      )
      .limit(1);
    if (!existing) {
      const [row] = await tx
        .insert(channelCalendarEvents)
        .values({
          ...values,
          organizationId: feed.organizationId,
          feedId: feed.id,
          externalUid: ev.uid,
          status: "active",
        })
        .returning();
      await reconcileEventBlock(row.id, tx);
      return { result: "inserted" as const, ...(await scoreConflict(tx, feed, row)), moved: null };
    }

    const reactivated = existing.status === "cancelled";
    const [row] = await tx
      .update(channelCalendarEvents)
      .set({ ...values, updatedAt: now, status: reactivated ? "active" : existing.status })
      .where(eq(channelCalendarEvents.id, existing.id))
      .returning();
    const datesChanged = existing.checkIn !== row.checkIn || existing.checkOut !== row.checkOut;
    if (!datesChanged && !reactivated) return { result: "updated" as const, hit: false, news: null, moved: null };
    // "Change it on the platform, and the calendar follows."
    const moved = datesChanged ? await followPlatform(tx, feed, row) : null;
    await reconcileEventBlock(row.id, tx);
    return { result: "updated" as const, ...(await scoreConflict(tx, feed, row)), moved };
  });
  if (done.moved) await resyncBookingCalendarBlock(done.moved);
  await announce(feed, done.news);
  return done.hit ? "conflict" : done.result;
}

/**
 * The guest changed the dates on the platform: the booking made from the stay
 * gets the same dates when they are free. Returns the booking that was moved.
 * When it cannot follow, the new nights stay closed and a conflict is opened.
 */
async function followPlatform(tx: DbExecutor, feed: FeedRow, ev: EventRow): Promise<string | null> {
  if (!ev.bookingId) return null;
  const [b] = await tx.select().from(bookings).where(eq(bookings.id, ev.bookingId)).limit(1);
  // Moved to another villa here: a person decides what the new dates mean.
  if (!b || b.villaId !== feed.villaId) return null;
  if (b.checkIn === ev.checkIn && b.checkOut === ev.checkOut) return null;
  const mayMove =
    ["inquiry", "tentative", "confirmed"].includes(b.status) ||
    (b.status === "checked_in" && b.checkIn === ev.checkIn);
  if (!mayMove) return null;
  const inTheWay = await findVillaConflicts(tx, {
    villaId: feed.villaId,
    from: ev.checkIn,
    to: ev.checkOut,
    exclude: { bookingId: b.id, blockSourceId: ev.id },
  });
  if (inTheWay.length > 0) return null;
  const after = {
    checkIn: ev.checkIn,
    checkOut: ev.checkOut,
    nights: Math.max(1, differenceInCalendarDays(new Date(ev.checkOut), new Date(ev.checkIn))),
  };
  await tx.update(bookings).set({ ...after, updatedAt: new Date() }).where(eq(bookings.id, b.id));
  await moveTasks(tx, b.organizationId, b, { villaId: b.villaId, ...after });
  await recordAuditEvent(
    {
      organizationId: b.organizationId,
      actorUserId: null,
      action: "booking.dates.follow_platform",
      entityType: "booking",
      entityId: b.id,
      before: { checkIn: b.checkIn, checkOut: b.checkOut },
      after,
      metadata: { feed: feed.feedName },
    },
    { tx: tx as never },
  );
  return b.id;
}

/**
 * Flag an imported event that overlaps (a) a booking — excluding the booking
 * the event itself was materialised into — or (b) an active event from a
 * DIFFERENT feed of the same villa: two channels sold the same nights, a real
 * double booking (severity critical).
 */
async function scoreConflict(
  tx: DbExecutor,
  feed: FeedRow,
  ev: Stay & Pick<EventRow, "id" | "bookingId">,
  /** False = only close what is over; a row a person settled is not opened again. */
  mayOpen = true,
): Promise<{ hit: boolean; news: News | null }> {
  const [booking] = await detectBookingConflicts(
    feed.villaId,
    ev.checkIn,
    ev.checkOut,
    ev.bookingId ?? undefined,
    tx,
  );

  const [sibling] = await tx
    .select({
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
        lt(channelCalendarEvents.checkIn, ev.checkOut),
        gt(channelCalendarEvents.checkOut, ev.checkIn),
      ),
    )
    .limit(1);

  if (!booking && !sibling) {
    await tx
      .update(channelCalendarEvents)
      .set({ conflictStatus: "none", conflictNotes: null })
      .where(eq(channelCalendarEvents.id, ev.id));
    await closeConflicts(tx, ev.id);
    return { hit: false, news: null };
  }

  if (!mayOpen) return { hit: true, news: null };

  await tx
    .update(channelCalendarEvents)
    .set({
      conflictStatus: "overlap",
      conflictNotes: booking
        ? `Overlaps booking ${booking.bookingCode} (${booking.checkIn} → ${booking.checkOut})`
        : `Overlaps ${sibling.feedName} reservation (${sibling.checkIn} → ${sibling.checkOut}) — possible double booking across channels`,
    })
    .where(eq(channelCalendarEvents.id, ev.id));
  const news = await openConflict(tx, feed, {
    eventId: ev.id,
    bookingId: booking?.id ?? null,
    conflictType: "overlap",
    severity: booking ? "warning" : "critical",
    description: booking
      ? `Calendar event "${ev.externalSummary ?? ev.externalUid}" (${ev.checkIn} → ${ev.checkOut}) overlaps existing booking ${booking.bookingCode}.`
      : `"${feed.feedName}" reservation ${ev.checkIn} → ${ev.checkOut} overlaps a ${sibling.feedName} reservation (${sibling.checkIn} → ${sibling.checkOut}). Two channels may have sold the same nights.`,
  });
  return { hit: true, news };
}

interface News {
  conflictId: string;
  title: string;
  body: string;
}

/** One unsettled conflict row per event. Returns what the team should hear, once. */
async function openConflict(
  tx: DbExecutor,
  feed: FeedRow,
  c: {
    eventId: string;
    bookingId: string | null;
    conflictType: "overlap" | "channel_mismatch";
    severity: "warning" | "critical";
    description: string;
  },
): Promise<News | null> {
  const [open] = await tx
    .select({ id: bookingConflicts.id })
    .from(bookingConflicts)
    .where(
      and(
        eq(bookingConflicts.calendarEventId, c.eventId),
        ne(bookingConflicts.status, "resolved"),
      ),
    )
    .limit(1);
  if (open) return null;
  const [row] = await tx
    .insert(bookingConflicts)
    .values({
      organizationId: feed.organizationId,
      villaId: feed.villaId,
      bookingId: c.bookingId,
      calendarEventId: c.eventId,
      conflictType: c.conflictType,
      severity: c.severity,
      description: c.description,
    })
    .returning({ id: bookingConflicts.id });
  return {
    conflictId: row.id,
    title: c.conflictType === "overlap" ? "Two stays on the same nights" : "A platform no longer has a stay",
    body: c.description,
  };
}

/** The nights are clear again, so nobody has to decide anything. */
async function closeConflicts(tx: DbExecutor, eventId: string): Promise<void> {
  await tx
    .update(bookingConflicts)
    .set({ status: "resolved", resolvedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(bookingConflicts.calendarEventId, eventId),
        inArray(bookingConflicts.status, ["open", "acknowledged"]),
      ),
    );
}

async function announce(feed: FeedRow, news: News | null): Promise<void> {
  if (!news || !feed.organizationId) return;
  try {
    await queueNotification({
      recipientType: "role",
      organizationId: feed.organizationId,
      channel: "in_app",
      templateKey: "calendar.conflict",
      title: news.title,
      body: news.body,
      dedupeKey: `calendar-conflict:${news.conflictId}`,
      payload: { conflictId: news.conflictId, role: "booking_manager" },
      priority: "high",
    });
  } catch (err) {
    logger.error("calendar conflict not announced", { area: "calendar.sync", conflictId: news.conflictId, error: err instanceof Error ? err.message : "unknown" });
  }
}

/**
 * A stay left the platform but its booking is still here. A link carries no word
 * of why, so the booking is never cancelled by itself: a person looks first.
 */
async function reportBookingLeftBehind(feed: FeedRow, ev: EventRow): Promise<void> {
  if (!ev.bookingId || ev.checkOut <= baliDate()) return;
  const db = requireDb();
  const [b] = await db
    .select({ id: bookings.id, code: bookings.bookingCode, status: bookings.status })
    .from(bookings)
    .where(eq(bookings.id, ev.bookingId))
    .limit(1);
  if (!b || !["inquiry", "tentative", "confirmed"].includes(b.status)) return;
  await announce(
    feed,
    await openConflict(db, feed, {
      eventId: ev.id,
      bookingId: b.id,
      conflictType: "channel_mismatch",
      severity: "warning",
      description: `${feed.feedName} no longer has the stay ${ev.checkIn} → ${ev.checkOut} behind booking ${b.code}. If the guest cancelled there, cancel the booking here and its nights go back on sale.`,
    }),
  );
}

/**
 * What changed on our side since the last run: a block that does not match its
 * stay any more, and conflicts that people have cleared by moving or cancelling.
 */
async function settleFeed(feed: FeedRow, seenUids: string[]): Promise<void> {
  const db = requireDb();
  const rows = await db
    .select({
      e: channelCalendarEvents,
      booking: { checkIn: bookings.checkIn, checkOut: bookings.checkOut, status: bookings.status, villaId: bookings.villaId },
      blockId: villaCalendarBlocks.id,
    })
    .from(channelCalendarEvents)
    .leftJoin(bookings, eq(bookings.id, channelCalendarEvents.bookingId))
    .leftJoin(
      villaCalendarBlocks,
      and(
        eq(villaCalendarBlocks.sourceType, CHANNEL_EVENT_BLOCK_SOURCE),
        eq(villaCalendarBlocks.sourceId, channelCalendarEvents.id),
        eq(villaCalendarBlocks.status, "active"),
      ),
    )
    .where(eq(channelCalendarEvents.feedId, feed.id));
  const seen = new Set(seenUids);
  for (const { e, booking, blockId } of rows) {
    const should = eventShouldBlock({
      eventStatus: e.status,
      booking: coveringBooking(booking, feed.villaId, e),
      feedStatus: feed.status,
      checkIn: e.checkIn,
      checkOut: e.checkOut,
    });
    if (should !== (blockId !== null)) await reconcileEventBlock(e.id);
    if (e.status === "active" && e.conflictStatus === "overlap" && seen.has(e.externalUid)) {
      await withVillaLock(feed.villaId, (tx) => scoreConflict(tx, feed, e, false));
    }
    if (e.status === "cancelled" && booking && ["cancelled", "no_show"].includes(booking.status)) {
      await closeConflicts(db, e.id);
    }
  }
}

/** The nights this event's own booking takes, if it still takes any. */
function coveringBooking(
  b: { checkIn: string; checkOut: string; status: string; villaId: string } | null,
  villaId: string,
  ev: { checkIn: string; checkOut: string },
): { checkIn: string; checkOut: string } | null {
  if (!b || b.status === "cancelled" || b.status === "no_show") return null;
  // The guest was moved to another villa here, so these nights are free on purpose.
  return b.villaId === villaId ? b : ev;
}

/**
 * Make the villa_calendar_blocks mirror of one imported event match the event
 * (idempotent): create / update an active `channel_hold` block while the event
 * holds dates, cancel it otherwise.
 */
export async function reconcileEventBlock(eventId: string, executor?: DbExecutor): Promise<void> {
  const db = executor ?? getDb();
  if (!db) return;

  const [row] = await db
    .select({
      id: channelCalendarEvents.id,
      status: channelCalendarEvents.status,
      checkIn: channelCalendarEvents.checkIn,
      checkOut: channelCalendarEvents.checkOut,
      summary: channelCalendarEvents.externalSummary,
      eventOrg: channelCalendarEvents.organizationId,
      feedStatus: channelCalendarFeeds.status,
      feedName: channelCalendarFeeds.feedName,
      feedOrg: channelCalendarFeeds.organizationId,
      villaId: channelCalendarFeeds.villaId,
      booking: { checkIn: bookings.checkIn, checkOut: bookings.checkOut, status: bookings.status, villaId: bookings.villaId },
    })
    .from(channelCalendarEvents)
    .innerJoin(
      channelCalendarFeeds,
      eq(channelCalendarFeeds.id, channelCalendarEvents.feedId),
    )
    .leftJoin(bookings, eq(bookings.id, channelCalendarEvents.bookingId))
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
    booking: coveringBooking(row.booking, row.villaId, row),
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

  // Another run may have made it a moment ago (partial unique source index): fine.
  await db
    .insert(villaCalendarBlocks)
    .values({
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
    })
    .onConflictDoNothing();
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
