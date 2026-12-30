/**
 * CHANNEL-MANAGER-W1 — pure rules for the iCal aggregator (no DB, no I/O),
 * shared by the sync engine, the cron job and the outbound export so the
 * behaviour is unit-testable.
 */

/** UID domain stamped on every event in OUR outbound feed (calendar-export/ics.ts). */
export const OWN_EXPORT_UID_DOMAIN = "ical.arconique.com";

/** An inbound event whose UID carries our export domain is our own feed echoed
 *  back by an OTA. Importing it would create a loop that keeps dates blocked
 *  after the real booking is cancelled — skip it. */
export function isOwnExportUid(uid: string): boolean {
  return uid.toLowerCase().endsWith(`@${OWN_EXPORT_UID_DOMAIN}`);
}

/** Error feeds are retried sooner than the normal interval (an OTA outage is
 *  usually short), but never more often than this. */
export const ERROR_RETRY_MAX_MINUTES = 60;

export interface FeedScheduleState {
  status: string;
  lastSuccessAt: Date | null;
  lastSyncedAt: Date | null;
  syncIntervalMinutes: number;
}

/**
 * Should the scheduled job sync this feed now?
 *  · paused / archived → never (operator decision).
 *  · active → when `syncIntervalMinutes` passed since the last SUCCESS.
 *  · error  → retried when min(interval, 60m) passed since the last ATTEMPT.
 *    Before this rule, one transient failure flipped a feed to `error` and the
 *    job (which only read `active`) never touched it again — sync stopped
 *    silently and the villa could be double-booked.
 */
export function isFeedDue(
  feed: FeedScheduleState,
  now: Date,
  respectInterval = true,
): boolean {
  if (feed.status !== "active" && feed.status !== "error") return false;
  if (!respectInterval) return true;
  const minutesSince = (d: Date | null) =>
    d ? (now.getTime() - d.getTime()) / 60_000 : Number.POSITIVE_INFINITY;
  if (feed.status === "error") {
    const wait = Math.min(feed.syncIntervalMinutes, ERROR_RETRY_MAX_MINUTES);
    return minutesSince(feed.lastSyncedAt) >= wait;
  }
  // The job starts on the minute and finishes a feed some seconds later. Without
  // the slack a 5 minute feed would miss every second run.
  return minutesSince(feed.lastSuccessAt) >= feed.syncIntervalMinutes - 1;
}

/** A feed is "stale" when it has not succeeded for two intervals, at least half an hour (or ever). */
export function feedHealth(
  feed: FeedScheduleState,
  now: Date,
): "healthy" | "stale" | "never" | "paused" {
  if (feed.status === "paused" || feed.status === "archived") return "paused";
  if (!feed.lastSuccessAt) return "never";
  const minutes = (now.getTime() - feed.lastSuccessAt.getTime()) / 60_000;
  return minutes > Math.max(30, feed.syncIntervalMinutes * 2) ? "stale" : "healthy";
}

export interface ParsedFeedSummary {
  /** The body looked like an iCalendar document (BEGIN:VCALENDAR). */
  looksLikeCalendar: boolean;
  eventCount: number;
  errorCount: number;
}

/**
 * Outcome of a fetched body:
 *  · not a calendar (an HTML login / error page) → `error`, keep existing events;
 *  · calendar where every VEVENT failed to parse → `error`, keep existing events;
 *  · otherwise `ok` (individual bad VEVENTs become a warning) and events that
 *    vanished from the feed are cancelled — including an empty calendar, which
 *    legitimately means "no reservations" (previously an empty feed never
 *    released its old dates).
 */
export function classifyParsedFeed(
  s: ParsedFeedSummary,
): { outcome: "ok" | "error"; cancelVanished: boolean } {
  if (!s.looksLikeCalendar) return { outcome: "error", cancelVanished: false };
  if (s.eventCount === 0 && s.errorCount > 0) {
    return { outcome: "error", cancelVanished: false };
  }
  return { outcome: "ok", cancelVanished: true };
}

/** Channel keys accepted by the export `?exclude=` parameter → feed types. */
const CHANNEL_FEED_TYPES: Record<string, string[]> = {
  airbnb: ["airbnb_ical"],
  booking: ["booking_ical"],
  "booking.com": ["booking_ical"],
  bookingcom: ["booking_ical"],
  vrbo: ["vrbo_ical"],
};

/** Feed types to leave out of an export served to `channel` (so an OTA is not
 *  sent its own reservations back). Unknown / empty → none excluded. */
export function excludedFeedTypesFor(channel: string | null | undefined): string[] {
  if (!channel) return [];
  return CHANNEL_FEED_TYPES[channel.trim().toLowerCase()] ?? [];
}

export interface EventBlockState {
  eventStatus: string;
  /** The booking made from this event, when it still takes nights. */
  booking: { checkIn: string; checkOut: string } | null;
  feedStatus: string;
  checkIn: string;
  checkOut: string;
}

/**
 * Should an imported event hold the villa in `villa_calendar_blocks`?
 * Active, its nights not already taken by the booking made from it, feed not
 * archived, and a non-empty date range. When the guest changed the dates on the
 * platform, or the booking was cancelled only here, the platform still holds the
 * nights, so they stay closed until both sides agree. Paused feeds keep their last-known
 * blocks — pausing stops fetching, it does not free the dates.
 */
export function eventShouldBlock(s: EventBlockState): boolean {
  return (
    s.eventStatus === "active" &&
    !(s.booking && s.booking.checkIn <= s.checkIn && s.booking.checkOut >= s.checkOut) &&
    s.feedStatus !== "archived" &&
    s.checkOut > s.checkIn
  );
}

/** A stay missing from one answer may be a hiccup of the platform. */
export const VANISH_GRACE_MINUTES = 4;

/**
 * Has a stay really left the feed? Only when the previous good answer did not
 * have it either, and some minutes have passed. Freeing nights five minutes late
 * costs nothing; freeing them by mistake sells them twice.
 */
export function hasVanished(lastSeenAt: Date, lastSuccessAt: Date | null, now: Date): boolean {
  return (
    lastSuccessAt !== null &&
    lastSeenAt.getTime() < lastSuccessAt.getTime() &&
    now.getTime() - lastSeenAt.getTime() >= VANISH_GRACE_MINUTES * 60_000
  );
}
