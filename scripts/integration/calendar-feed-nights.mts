// Calendar feeds (iCal) on a THROWAWAY local Postgres: an imported stay takes the
// nights by the same rule as every other booking. The feed file is served by a stub.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

const A = await makeOrg("ICA", "management");
loginAs(A);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"icp" + tag}, 'P', 'Bali') returning id`;
const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), 'IC1', ${"ic1" + tag}, 'IC1', 2, 'occupied') returning id`;
const [feed] = await sql`insert into channel_calendar_feeds (organization_id, villa_id, feed_name, feed_url) values (${A.orgId}, ${v.id}, 'Airbnb', 'https://8.8.8.8/feed.ics') returning id`;

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const ics = (stays: [string, string, string][]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...stays.flatMap(([uid, a, b]) => [
    "BEGIN:VEVENT", `UID:${uid}${tag}`, `DTSTART;VALUE=DATE:${a.replaceAll("-", "")}`, `DTEND;VALUE=DATE:${b.replaceAll("-", "")}`, "SUMMARY:Reserved", "END:VEVENT",
  ]), "END:VCALENDAR"].join("\r\n");
let body = "";
globalThis.fetch = (async () => new Response(body, { status: 200, headers: { "content-type": "text/calendar" } })) as typeof fetch;

const { syncCalendarFeed, materialiseCalendarEventAsBooking } = await import("../../src/features/integrations/calendar-sync/sync-engine");
const { freeVillaIds } = await import("../../src/features/availability/occupancy");
const { listAvailableVillas } = await import("../../src/features/availability/services");
const { getDb } = await import("../../src/lib/db/client");
const free = async (a: number, b: number) => (await freeVillaIds(getDb()!, [v.id], day(a), day(b))).has(v.id);
const evt = async (uid: string) => (await sql`select * from channel_calendar_events where external_uid = ${uid + tag}`)[0];

const at = (n: number) => new Date(day(n) + "T00:00:00Z");
const list = async (a: number, b: number) => (await listAvailableVillas({ rangeStart: at(a), rangeEnd: at(b) })).length;
check("a villa that is occupied today is still listed for free later nights", (await list(30, 31)) === 1);

await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, gross_amount) values (${A.orgId}, ${v.id}, ${"IC" + tag}, 'checked_in', ${day(1)}, ${day(4)}, 3, 100)`;
body = ics([["free", day(10), day(13)], ["clash", day(3), day(6)], ["next", day(13), day(15)]]);
const res = await syncCalendarFeed(feed.id);
check("the feed is read without an error", !JSON.stringify(res).includes('"error":"'), JSON.stringify(res));
check("an imported stay closes its nights", !(await free(10, 13)) && !(await free(12, 13)) && (await free(8, 10)));
check("an imported stay over a guest already in the villa is marked", (await evt("clash"))?.conflict_status === "overlap", (await evt("clash"))?.conflict_notes);
check("back-to-back stays are not a conflict", (await evt("next"))?.conflict_status !== "overlap");
check("the villa is not offered for those nights", (await list(10, 11)) === 0);

const two = await Promise.all([1, 2, 3].map(async () => materialiseCalendarEventAsBooking((await evt("free")).id)));
check("three clicks at once make one booking and all get it", new Set(two.map((r) => r.bookingId)).size === 1 && !!two[0].bookingId, JSON.stringify(two));
const clash = await materialiseCalendarEventAsBooking((await evt("clash")).id);
check("a clashing stay is not turned into a booking", !clash.bookingId && !!clash.error, JSON.stringify(clash));
check("the new booking still holds the nights", !(await free(10, 13)));

// ── The platform changes its mind ────────────────────────────────────────────
const bookingId = two[0].bookingId!;
const book = async () => (await sql`select check_in::text a, check_out::text b, status from bookings where id = ${bookingId}`)[0];
const open = async (uid: string) => (await sql`select count(*)::int n from booking_conflicts where calendar_event_id = ${(await evt(uid)).id} and status = 'open'`)[0].n;
/** As if the last good read was five minutes ago. */
const later = async () => {
  await sql`update channel_calendar_events set last_seen_at = last_seen_at - interval '5 minutes' where feed_id = ${feed.id}`;
  await sql`update channel_calendar_feeds set last_success_at = last_success_at - interval '5 minutes', last_synced_at = last_synced_at - interval '5 minutes' where id = ${feed.id}`;
};
body = ics([["free", day(9), day(12)], ["clash", day(3), day(6)], ["next", day(13), day(15)]]);
await syncCalendarFeed(feed.id);
check("dates changed on the platform move the booking", (await book()).a === day(9) && (await book()).b === day(12), JSON.stringify(await book()));
check("the nights follow: old one free, new one taken", (await free(12, 13)) && !(await free(9, 10)));

body = ics([["free", day(9), day(14)], ["clash", day(3), day(6)], ["next", day(13), day(15)]]);
await syncCalendarFeed(feed.id);
check("a change that cannot fit leaves the booking and keeps the nights closed", (await book()).b === day(12) && !(await free(12, 13)), JSON.stringify(await book()));
body = ics([["free", day(9), day(12)], ["clash", day(3), day(6)], ["next", day(13), day(15)]]);
await syncCalendarFeed(feed.id);
check("and opens them when the platform goes back", await free(12, 13));

await later();
body = ics([["clash", day(3), day(6)], ["free", day(9), day(12)]]);
await syncCalendarFeed(feed.id);
check("one answer without a stay frees nothing", !(await free(13, 15)));
await later();
await syncCalendarFeed(feed.id);
check("the second one does", await free(13, 15));

await sql`update bookings set status = 'cancelled' where booking_code = ${"IC" + tag}`;
check("a conflict is open while two stays overlap", (await open("clash")) === 1);
await syncCalendarFeed(feed.id);
check("and settles by itself when one of them is cancelled", (await open("clash")) === 0 && (await evt("clash")).conflict_status === "none");

await sql`update bookings set status = 'cancelled' where id = ${bookingId}`;
await syncCalendarFeed(feed.id);
check("cancelled only here: the platform still holds the nights, so they stay closed", !(await free(9, 12)));
await sql`update bookings set status = 'confirmed' where id = ${bookingId}`;
for (let i = 0; i < 2; i++) { await later(); body = ics([["clash", day(3), day(6)]]); await syncCalendarFeed(feed.id); }
check("a stay gone from the platform does not cancel the booking, it asks a person", (await book()).status === "confirmed" && (await open("free")) === 1);

// ── Asked at the moment of booking ───────────────────────────────────────────
const { askPlatformsNow } = await import("../../src/features/integrations/calendar-sync/fresh");
body = ics([["clash", day(3), day(6)], ["minute-ago", day(20), day(23)]]);
await askPlatformsNow(v.id);
check("a calendar read seconds ago is not asked again", await free(20, 23));
await later();
let asked = 0;
const stub = globalThis.fetch;
globalThis.fetch = (async (...a: Parameters<typeof fetch>) => (asked++, stub(...a))) as typeof fetch;
await Promise.all([1, 2, 3, 4].map(() => askPlatformsNow(v.id)));
check("a stay sold a minute ago is seen before the nights are promised", !(await free(20, 23)));
check("four buyers at once ask the platform once", asked === 1, String(asked));
await later();
globalThis.fetch = (() => new Promise(() => {})) as typeof fetch;
const t0 = Date.now();
await askPlatformsNow(v.id);
check("a silent platform holds nobody up for long", Date.now() - t0 < 5_500, `${Date.now() - t0} ms`);
globalThis.fetch = stub;

// ── Our calendar for the platforms ───────────────────────────────────────────
const { loadIcsCalendarByToken } = await import("../../src/features/integrations/calendar-export/services");
const { hashFeedToken } = await import("../../src/features/integrations/calendar-export/token");
const token = "t".repeat(37) + tag;
await sql`insert into villa_ical_export_tokens (organization_id, villa_id, token_hash, token_prefix, is_active) values (${A.orgId}, ${v.id}, ${hashFeedToken(token)}, 'tttttt', true)`;
await sql`update channel_calendar_feeds set feed_type = 'airbnb_ical', status = 'active' where id = ${feed.id}`;
await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, gross_amount) values (${A.orgId}, ${v.id}, ${"ICT" + tag}, 'tentative', ${day(40)}, ${day(42)}, 2, 100)`;
const out = async (exclude?: string) => (await loadIcsCalendarByToken(token, new Date(), { excludeChannel: exclude }))!.icsBody;
const has = (text: string, d: number) => text.includes(`DTSTART;VALUE=DATE:${day(d).replaceAll("-", "")}`);
check("a booking not confirmed yet is closed on the platforms too", has(await out(), 40));
check("another platform sees the Airbnb stay", has(await out(), 20));
check("Airbnb does not get its own stay back", !has(await out("airbnb"), 20) && has(await out("airbnb"), 40));

// ── The stamp that open calendars ask for ────────────────────────────────────
const { calendarStamp } = await import("../../src/features/calendar/stamp");
const s1 = await calendarStamp(A.orgId);
check("the stamp stands still while nothing changes", s1 === (await calendarStamp(A.orgId)));
await sql`update bookings set check_out = ${day(43)} where booking_code = ${"ICT" + tag}`;
check("and changes with a booking", s1 !== (await calendarStamp(A.orgId)));
await done();
