/**
 * Phase 4 #1 — channel manager W1 (iCal aggregator).
 *  - Error feeds are retried by the scheduler (one transient failure used to
 *    stop a feed forever).
 *  - Parse outcomes: HTML page / unreadable calendar keep existing events; an
 *    empty calendar releases them.
 *  - Imported events block the villa (villa_calendar_blocks channel_hold) and
 *    are re-exported to the OTHER channels; our own UIDs are never re-imported.
 *  - The unauthenticated sync internals are no longer "use server" exports.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  classifyParsedFeed,
  eventShouldBlock,
  excludedFeedTypesFor,
  feedHealth,
  hasVanished,
  isFeedDue,
  isOwnExportUid,
} from "../src/features/integrations/calendar-sync/sync-policy";

const read = (p: string) => readFileSync(p, "utf8");
const NOW = new Date("2026-12-07T12:00:00Z");
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

test("isFeedDue: active feeds follow the interval since last success", () => {
  const base = { status: "active", lastSyncedAt: null, syncIntervalMinutes: 180 };
  assert.equal(isFeedDue({ ...base, lastSuccessAt: null }, NOW), true);
  assert.equal(isFeedDue({ ...base, lastSuccessAt: minsAgo(60) }, NOW), false);
  assert.equal(isFeedDue({ ...base, lastSuccessAt: minsAgo(181) }, NOW), true);
  assert.equal(isFeedDue({ ...base, lastSuccessAt: minsAgo(60) }, NOW, false), true);
});

test("isFeedDue: a 5 minute feed is read by every 5 minute run", () => {
  const f = { status: "active", lastSyncedAt: null, syncIntervalMinutes: 5 };
  assert.equal(isFeedDue({ ...f, lastSuccessAt: minsAgo(4.8) }, NOW), true);
  assert.equal(isFeedDue({ ...f, lastSuccessAt: minsAgo(2) }, NOW), false);
});

test("hasVanished: one missing answer frees nothing, the second does", () => {
  assert.equal(hasVanished(minsAgo(5), minsAgo(5), NOW), false); // first miss
  assert.equal(hasVanished(minsAgo(10), minsAgo(5), NOW), true);
  assert.equal(hasVanished(minsAgo(2), minsAgo(1), NOW), false); // two reads within seconds
  assert.equal(hasVanished(minsAgo(10), null, NOW), false);
});

test("isFeedDue: error feeds are retried (min(interval, 60m) after last attempt)", () => {
  const err = { status: "error", lastSuccessAt: null, syncIntervalMinutes: 180 };
  assert.equal(isFeedDue({ ...err, lastSyncedAt: minsAgo(30) }, NOW), false);
  assert.equal(isFeedDue({ ...err, lastSyncedAt: minsAgo(61) }, NOW), true);
  assert.equal(
    isFeedDue({ ...err, syncIntervalMinutes: 30, lastSyncedAt: minsAgo(31) }, NOW),
    true,
  );
  assert.equal(isFeedDue({ ...err, lastSyncedAt: null }, NOW), true);
});

test("isFeedDue: paused / archived feeds are never auto-synced", () => {
  for (const status of ["paused", "archived"]) {
    assert.equal(
      isFeedDue(
        { status, lastSuccessAt: null, lastSyncedAt: null, syncIntervalMinutes: 15 },
        NOW,
        false,
      ),
      false,
    );
  }
});

test("feedHealth: stale after two intervals without success", () => {
  const f = { status: "active", lastSyncedAt: null, syncIntervalMinutes: 180 };
  assert.equal(feedHealth({ ...f, lastSuccessAt: null }, NOW), "never");
  assert.equal(feedHealth({ ...f, lastSuccessAt: minsAgo(200) }, NOW), "healthy");
  assert.equal(feedHealth({ ...f, lastSuccessAt: minsAgo(400) }, NOW), "stale");
  assert.equal(feedHealth({ ...f, status: "paused", lastSuccessAt: null }, NOW), "paused");
});

test("classifyParsedFeed: never wipe events on a non-calendar or unreadable body", () => {
  assert.deepEqual(
    classifyParsedFeed({ looksLikeCalendar: false, eventCount: 0, errorCount: 0 }),
    { outcome: "error", cancelVanished: false },
  );
  assert.deepEqual(
    classifyParsedFeed({ looksLikeCalendar: true, eventCount: 0, errorCount: 3 }),
    { outcome: "error", cancelVanished: false },
  );
  // Empty but valid calendar = no reservations → release old dates.
  assert.deepEqual(
    classifyParsedFeed({ looksLikeCalendar: true, eventCount: 0, errorCount: 0 }),
    { outcome: "ok", cancelVanished: true },
  );
  // Partial parse is a success with a warning, not a dead feed.
  assert.deepEqual(
    classifyParsedFeed({ looksLikeCalendar: true, eventCount: 5, errorCount: 1 }),
    { outcome: "ok", cancelVanished: true },
  );
});

test("loop guard: our own exported UIDs are recognised", () => {
  assert.equal(isOwnExportUid("booking-123@ical.arconique.com"), true);
  assert.equal(isOwnExportUid("CHANNEL-9@ICAL.ARCONIQUE.COM"), true);
  assert.equal(isOwnExportUid("abc123@airbnb.com"), false);
});

test("export ?exclude= maps channels to feed types", () => {
  assert.deepEqual(excludedFeedTypesFor("airbnb"), ["airbnb_ical"]);
  assert.deepEqual(excludedFeedTypesFor("Booking"), ["booking_ical"]);
  assert.deepEqual(excludedFeedTypesFor("vrbo"), ["vrbo_ical"]);
  assert.deepEqual(excludedFeedTypesFor(null), []);
  assert.deepEqual(excludedFeedTypesFor("'; drop table"), []);
});

test("eventShouldBlock: only active, unbooked events of live feeds hold dates", () => {
  const ok = {
    eventStatus: "active",
    booking: null,
    feedStatus: "active",
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
  };
  assert.equal(eventShouldBlock(ok), true);
  assert.equal(eventShouldBlock({ ...ok, feedStatus: "paused" }), true);
  assert.equal(eventShouldBlock({ ...ok, feedStatus: "error" }), true);
  assert.equal(eventShouldBlock({ ...ok, feedStatus: "archived" }), false);
  assert.equal(eventShouldBlock({ ...ok, eventStatus: "cancelled" }), false);
  assert.equal(eventShouldBlock({ ...ok, eventStatus: "ignored" }), false);
  const booking = { checkIn: ok.checkIn, checkOut: ok.checkOut };
  assert.equal(eventShouldBlock({ ...ok, booking }), false);
  // The guest added a night on the platform and the booking here has not followed.
  assert.equal(eventShouldBlock({ ...ok, booking, checkOut: "2026-12-13" }), true);
  assert.equal(eventShouldBlock({ ...ok, checkOut: "2026-12-10" }), false);
});

test("wiring: scheduler reads active+error feeds through isFeedDue", () => {
  const job = read("src/features/jobs/calendar-sync-job.ts");
  assert.match(job, /inArray\(channelCalendarFeeds\.status, \["active", "error"\]\)/);
  assert.match(job, /isFeedDue\(/);
  assert.match(job, /calendar-sync\/sync-engine/);
});

test("wiring: sync internals are server-only, not 'use server' exports", () => {
  const actions = read("src/features/integrations/calendar-sync/actions.ts");
  assert.doesNotMatch(actions, /export async function syncCalendarFeed\b/);
  assert.doesNotMatch(actions, /export async function materialiseCalendarEventAsBooking\b/);
  const engine = read("src/features/integrations/calendar-sync/sync-engine.ts");
  assert.match(engine, /^import "server-only";/);
  assert.match(engine, /redirect: "manual"/);
  assert.match(engine, /blockType: "channel_hold"/);
  assert.match(engine, /isOwnExportUid/);
});

test("wiring: export re-publishes imported events and honours ?exclude=", () => {
  const svc = read("src/features/integrations/calendar-export/services.ts");
  // The link shows what the rest of the system treats as occupied.
  assert.match(svc, /occupiedRanges\(/);
  assert.match(svc, /staysOfChannel\(/);
  assert.match(svc, /excludeChannel/);
  const route = read("src/app/api/ical/[token]/route.ts");
  assert.match(route, /searchParams\.get\("exclude"\)/);
});
