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
await done();
