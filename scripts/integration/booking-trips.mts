// A group chooses a villa together: the link, names, likes, comments, limits, deletion.
// Real server actions against the local database.
import { sql, tag, check, done, makeOrg, fd } from "./_harness/world.mts";

const actions = await import("../../src/features/booking-site/trip-actions");
const trips = await import("../../src/features/booking-site/trips");
const nextHeaders = (await import("next/headers")) as unknown as { default?: { cookies: () => Promise<unknown> }; cookies: () => Promise<unknown> };
const cookies = nextHeaders.default?.cookies ?? nextHeaders.cookies;
const { hashHoldToken } = await import("../../src/features/direct-booking/token");

const A = await makeOrg("TRIP", "management");
const B = await makeOrg("TRIPB", "management");
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
let n = 0;
async function villa(org: string, name: string) {
  const k = `${tag}t${++n}`;
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${"tp" + k}, 'P', 'Bali') returning id`;
  const [v] = await sql`insert into villas (project_id, slug, unit_code, name, asset_type_id) values (${p.id}, ${"tv" + k}, ${"T" + k}, ${name}, (select id from asset_types limit 1)) returning id`;
  return v.id as string;
}
const v1 = await villa(A.orgId, "Sea villa");
const v2 = await villa(A.orgId, "Garden villa");
const unlisted = await villa(A.orgId, "Unlisted villa");
const vB = await villa(B.orgId, "Foreign villa");
const slug = `trip-${tag}`;
const slugB = `tripb-${tag}`;
await sql`insert into org_booking_sites (organization_id, slug, title, villa_ids) values (${A.orgId}, ${slug}, 'Sea Stays', ${[v1, v2]}), (${B.orgId}, ${slugB}, 'Other', ${[vB]})`;
await sql`insert into org_work_tools (organization_id, booking_site) values (${A.orgId}, true), (${B.orgId}, true)`;
await sql`delete from direct_booking_hold_rate_limits where ip_hash like 'trip-%'`;

// One cookie jar is one phone.
const jar = (await cookies()) as unknown as { getAll(): { name: string; value: string }[]; set(k: string, v: string): void; delete(k: string): void };
const phones = new Map<string, { name: string; value: string }[]>();
let holding = "";
function phone(who: string) {
  if (holding) phones.set(holding, jar.getAll());
  for (const c of jar.getAll()) jar.delete(c.name);
  for (const c of phones.get(who) ?? []) jar.set(c.name, c.value);
  holding = who;
}
type Act = (s: null, f: FormData) => Promise<{ ok: boolean; problem?: string; text?: string } | null>;
async function go(a: unknown, o: Record<string, string>): Promise<{ ok?: boolean; problem?: string; text?: string; to?: string }> {
  try {
    return (await (a as Act)(null, fd({ slug, ...o }))) ?? {};
  } catch (e) {
    const digest = String((e as { digest?: string }).digest ?? "");
    if (!digest.startsWith("NEXT_REDIRECT")) throw e;
    return { to: digest.split(";")[2] };
  }
}
const count = async (table: string, tripId: string) => Number((await sql`select count(*)::int n from ${sql(table)} where trip_id = ${tripId}`)[0].n);

// ── starting ─────────────────────────────────────────────────────────────────
phone("anna");
check("start: a name is needed", (await go(actions.startTripAction, { name: " ", villaId: v1 })).problem === "name");
check("start: wrong dates are refused", (await go(actions.startTripAction, { name: "Anna", in: "2027-05-10", out: "2027-05-01" })).problem === "dates");
const started = await go(actions.startTripAction, { name: "Anna", title: "Bali", villaId: v1, in: "2027-05-01", out: "2027-05-05", guests: "4", lang: "ru" });
const token = /together\/([\w-]{43})\?lang=ru$/.exec(started.to ?? "")?.[1] ?? "";
check("start: opens the new link", !!token, JSON.stringify(started));
const trip = (await trips.findTrip(A.orgId, token))!;
check("start: dates and guests are kept", trip.checkIn === "2027-05-01" && trip.guests === 4);
const stored = await sql`select row_to_json(t)::text || (select string_agg(row_to_json(m)::text, '') from booking_trip_members m where m.trip_id = t.id) as all from booking_trips t where id = ${trip.id}`;
check("start: the link and the device secret are not stored", !stored[0].all.includes(token) && !jar.getAll().some((c) => stored[0].all.includes(c.value)));
check("start: the device remembers the trip", (await trips.lastTrip(A.orgId))?.trip.id === trip.id);

// ── reading ──────────────────────────────────────────────────────────────────
check("read: another company's site does not open it", (await trips.findTrip(B.orgId, token)) === null);
check("read: a wrong link opens nothing", (await trips.findTrip(A.orgId, token.slice(0, 42) + "_")) === null && (await trips.tripPulse("x")) === null);
check("write: not through another company's site", (await go(actions.commentAction, { slug: slugB, token, body: "hi" })).problem === "gone");

// ── a friend ─────────────────────────────────────────────────────────────────
phone("boris");
check("friend: reads without joining", (await trips.loadTripBoard(trip.id)).villas.length === 1);
check("friend: cannot comment before joining, and the text comes back", await go(actions.commentAction, { token, villaId: v1, body: "Nice" }).then((r) => r.problem === "join" && r.text === "Nice"));
check("friend: cannot like before joining", (await go(actions.likeVillaAction, { token, villaId: v1, like: "1" })).problem === "join");
check("friend: cannot take a name already here", (await go(actions.joinTripAction, { token, name: "ANNA" })).problem === "taken");
check("friend: joins", (await go(actions.joinTripAction, { token, name: "Boris" })).ok === true);
const before = await trips.tripPulse(token);
check("friend: likes; a double tap is one like", await Promise.all([1, 2].map(() => go(actions.likeVillaAction, { token, villaId: v1, like: "1" }))).then(async (r) => r.every((x) => x.ok) && (await count("booking_trip_likes", trip.id)) === 1));
check("pulse: moves after a change", (await trips.tripPulse(token)) !== before);
check("friend: comments on a villa and on the trip", !!(await go(actions.commentAction, { token, villaId: v1, body: "Pool!" })).ok && !!(await go(actions.commentAction, { token, body: "When?" })).ok);
check("friend: an empty comment is refused", (await go(actions.commentAction, { token, body: " \n" })).problem === "empty");
check("friend: adds a villa", !!(await go(actions.addVillaAction, { token, villaId: v2, lang: "en" })).to);
check("villa: one not on the site is refused", (await go(actions.addVillaAction, { token, villaId: unlisted })).problem === "gone" && (await go(actions.addVillaAction, { token, villaId: vB })).problem === "gone");
check("villa: no comment on a villa outside the trip", (await go(actions.commentAction, { token, villaId: vB, body: "x" })).problem === "gone");
check("friend: changes the dates", !!(await go(actions.changeStayAction, { token, in: "2027-06-01", out: "2027-06-03", guests: "5" })).ok && (await sql`select guests from booking_trips where id = ${trip.id}`)[0].guests === 5);

// ── who may remove what ──────────────────────────────────────────────────────
phone("anna");
await go(actions.commentAction, { token, body: "Anna's words" });
const [annas] = await sql`select id from booking_trip_comments where trip_id = ${trip.id} and body = 'Anna''s words'`;
const [boris] = await sql`select id from booking_trip_comments where trip_id = ${trip.id} and body = 'When?'`;
phone("boris");
check("remove: not someone else's comment", (await go(actions.deleteCommentAction, { token, commentId: annas.id })).problem === "not_yours");
check("remove: not someone else's villa", (await go(actions.removeVillaAction, { token, villaId: v1 })).problem === "not_yours");
check("remove: only the starter deletes the trip", (await go(actions.deleteTripAction, { token, lang: "en" })).problem === "not_yours");
phone("anna");
check("remove: the starter can remove any comment", !!(await go(actions.deleteCommentAction, { token, commentId: boris.id })).ok);
// A comment of another trip cannot be reached through this one.
const other = await go(actions.startTripAction, { name: "Anna", villaId: v1 });
const otherToken = /together\/([\w-]{43})/.exec(other.to ?? "")?.[1] ?? "";
await go(actions.deleteCommentAction, { token: otherToken, commentId: annas.id });
check("remove: a comment of another trip stays", (await sql`select 1 from booking_trip_comments where id = ${annas.id}`).length === 1);
check("remove: a villa takes its likes and comments", !!(await go(actions.removeVillaAction, { token, villaId: v1 })).ok && (await count("booking_trip_likes", trip.id)) === 0 && (await sql`select 1 from booking_trip_comments where trip_id = ${trip.id} and villa_id = ${v1}`).length === 0);

// ── limits ───────────────────────────────────────────────────────────────────
await sql`insert into booking_trip_members (trip_id, name, secret_hash) select ${trip.id}, 'P' || g, 'x' || g from generate_series(1, 27) g`;
const joins: string[] = [];
for (const who of ["x1", "x2"]) {
  phone(who);
  joins.push(String((await go(actions.joinTripAction, { token, name: who })).problem ?? "ok"));
}
check("limit: 30 people", joins.join() === "ok,full", joins.join());
await sql`insert into booking_trip_comments (trip_id, member_id, body) select ${trip.id}, (select id from booking_trip_members where trip_id = ${trip.id} limit 1), 'c' from generate_series(1, 499)`;
phone("anna");
check("limit: 500 comments", (await go(actions.commentAction, { token, body: "one more" })).problem === "full_comments");
let slow = "";
for (let i = 0; i < 12 && slow !== "slow"; i++) slow = String((await go(actions.startTripAction, { name: "Bot" })).problem ?? "");
check("limit: one address cannot start trips without end", slow === "slow");

// ── the end ──────────────────────────────────────────────────────────────────
await sql`update org_work_tools set booking_site = false where organization_id = ${A.orgId}`;
check("off: nothing can be written while the site is off", (await go(actions.commentAction, { token, body: "x" })).problem === "gone");
await sql`update org_work_tools set booking_site = true where organization_id = ${A.orgId}`;
check("delete: by the starter, with everything in it", !!(await go(actions.deleteTripAction, { token, lang: "en" })).to && (await count("booking_trip_members", trip.id)) === 0 && (await count("booking_trip_comments", trip.id)) === 0);
await sql`update booking_trips set expires_at = now() - interval '1 day' where token_hash = ${hashHoldToken(otherToken)}`;
check("expired: does not open", (await trips.tripPulse(otherToken)) === null && (await trips.findTrip(A.orgId, otherToken)) === null);
await trips.purgeEndedTrips(B.orgId);
const kept = (await sql`select 1 from booking_trips where token_hash = ${hashHoldToken(otherToken)}`).length;
await trips.purgeEndedTrips(A.orgId);
check("expired: the nightly pass deletes it, in its own company only", kept === 1 && (await sql`select 1 from booking_trips where token_hash = ${hashHoldToken(otherToken)}`).length === 0);
done();
