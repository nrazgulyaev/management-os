// Live channels end to end on a THROWAWAY local Postgres with an imitation of the
// delivery service: connect, observe, go live, sell, conflict, outage, stop, repair.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";
import { FakeChannex } from "./_harness/fake-channex.mts";

delete (BigInt.prototype as { toJSON?: unknown }).toJSON;
const fx = new FakeChannex();
fx.install();

const setup = await import("../../src/lib/channel-manager/delivery/setup");
const worker = await import("../../src/lib/channel-manager/delivery/worker");
const dispatcher = await import("../../src/lib/channel-manager/delivery/dispatcher");
const intake = await import("../../src/lib/channel-manager/delivery/intake");
const queries = await import("../../src/features/channels/delivery-queries");
const actions = await import("../../src/features/channels/delivery-actions");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const A = await makeOrg("DLA", "management");
const B = await makeOrg("DLB", "management");
const actA = { organizationId: A.orgId, userId: A.userId };
const actB = { organizationId: B.orgId, userId: B.userId };
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const mkVilla = async (orgId: string, code: string, price = 20000) => {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${orgId}, ${code + "p" + tag}, ${code}, 'Bali') returning id`;
  const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), ${code}, ${code.toLowerCase() + tag}, ${code}, 2, 'ready') returning id`;
  if (price) await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${orgId}, ${"RS" + code + tag}, ${"R" + code + tag}, 'villa', ${v.id}, ${price}, 'USD', 'active')`;
  return v.id as string;
};
const book = async (orgId: string, villaId: string, from: string, to: string) =>
  (await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, gross_amount, currency) values (${orgId}, ${villaId}, ${"M" + Math.random().toString(36).slice(2, 10)}, 'confirmed', ${from}, ${to}, 2, 100, 'USD') returning id`)[0].id as string;
/** What a villa needs before it may be sold: owner, commission, listing card, photo. */
const readyToSell = async (orgId: string, villaId: string) => {
  const [o] = await sql`insert into owners (organization_id, display_name, commission_pct) values (${orgId}, 'Owner', 0.2) returning id`;
  await sql`insert into ownership_shares (organization_id, owner_id, villa_id, share_percent, starts_on) values (${orgId}, ${o.id}, ${villaId}, 100, ${day(-1)})`;
  await sql`insert into villa_listing_profiles (organization_id, villa_id, title, description, max_guests) values (${orgId}, ${villaId}, 'Villa by the sea', 'Two bedrooms and a pool.', 4)`;
  await sql`insert into villa_photos (organization_id, villa_id, url) values (${orgId}, ${villaId}, 'https://x.test/p.jpg')`;
};
const run = () => worker.runDelivery({ budgetMs: 20_000, once: true });
const outbox = (villaId: string) => sql`select * from channel_outbox where villa_id = ${villaId} order by version`;
const link = async (villaId: string) => (await sql`select * from channel_villa_links where villa_id = ${villaId}`)[0];
const makeDue = () => sql`update channel_outbox set next_attempt_at = now() where status = 'pending'`;
const alerts = (kind: string) => sql`select * from channel_alerts where kind = ${kind} and organization_id = ${A.orgId} and resolved_at is null`;

// ---- 1. account, villa, observation ----
const v1 = await mkVilla(A.orgId, "SEA");
check("1 without an account a villa cannot be prepared", (await setup.linkVilla(actA, v1)).ok === false);
check("1 a wrong key is refused", (await setup.saveAccount(actA, { apiKey: "wrong-key-000", environment: "staging", publicUrl: null })).ok === false);
const saved = await setup.saveAccount(actA, { apiKey: fx.key, environment: "staging", publicUrl: "https://app.example.test" });
check("1 the account is saved, its key encrypted", saved.ok && !JSON.stringify((await sql`select credentials, webhook_secret from channel_transport_accounts where organization_id = ${A.orgId}`)[0]).includes(fx.key), JSON.stringify(saved));
const [acc] = await sql`select * from channel_transport_accounts where organization_id = ${A.orgId}`;
const v0 = await mkVilla(A.orgId, "NOPRICE", 0);
check("1 a villa without prices cannot be prepared", (await setup.linkVilla(actA, v0)).ok === false);
check("1 another company cannot prepare this villa", (await setup.linkVilla(actB, v1)).ok === false);
await book(A.orgId, v1, day(10), day(13));
const linked = await setup.linkVilla(actA, v1);
const l1 = await link(v1);
check("1 the villa starts in observation", linked.ok && l1?.mode === "observe", JSON.stringify(linked));
const urls = await setup.startConnection(actA, { villaId: v1, channel: "airbnb", publicUrl: "https://app.example.test" });
check("1 Airbnb gives a sign-in page", urls.ok && !!urls.signInUrl?.startsWith("https://www.airbnb.com/"), JSON.stringify(urls));
const state = fx.calls.findLast((c) => c.path === "/meta/airbnb/connection_link")!.body!.connection_link.token as string;
const abb = [...fx.channels.keys()][0];
check("1 a forged return is refused", (await setup.finishSignIn(actA, { state: state.slice(0, -4) + "AAAA", channelId: abb })).ok === false);
check("1 another company cannot use the return", (await setup.finishSignIn(actB, { state, channelId: abb })).ok === false);
const back = await setup.finishSignIn(actA, { state, channelId: abb });
const connA = back.ok ? back.connectionId : "";
const ls = await setup.listPlatformListings(actA, connA);
check("1 the platform's listings are shown", ls.ok && ls.listings.length === 2);
check("1 a listing is chosen", (await setup.chooseListing(actA, { connectionId: connA, listingId: "L1" })).ok);
const bdc = await setup.startConnection(actA, { villaId: v1, channel: "booking_com", platformPropertyId: "6519420", publicUrl: "" });
check("1 Booking.com checks the property number", bdc.ok && bdc.listings?.[0]?.rates.length === 1, JSON.stringify(bdc));
check("1 a wrong number is refused", (await setup.startConnection(actA, { villaId: v1, channel: "booking_com", platformPropertyId: "1", publicUrl: "" })).ok === false);
const connB = bdc.ok ? bdc.connectionId : "";
check("1 its room and rate are chosen", (await setup.chooseListing(actA, { connectionId: connB, listingId: "1001", rateId: "501", platformPropertyId: "6519420" })).ok);

const beforeObserve = fx.count("/availability") + fx.count("/restrictions");
await run();
const seen = await outbox(v1);
check("2 in observation everything is worked out and nothing is sent", seen.length > 0 && seen.every((r) => r.status === "observed") && fx.count("/availability") + fx.count("/restrictions") === beforeObserve, seen.map((r) => r.status).join());
check("2 what would be sent is recorded", JSON.stringify(seen.find((r) => r.kind === "availability")?.result).includes(day(10)));
check("2 no platform heard anything", fx.platformSyncs.length === 0 && [...fx.channels.values()].every((c) => c.mappings.length === 0));
loginAs(A);
const bare = await setup.goLive(actA, v1);
check("2 without owner, commission and listing card nothing is switched on", !bare.ok && /Owner and shares/.test(bare.error) && /Listing card/.test(bare.error) && fx.platformSyncs.length === 0 && (await link(v1)).mode === "observe", JSON.stringify(bare));
await readyToSell(A.orgId, v1);
const preview = await queries.getGoLivePreview(v1);
check("2 before and after are shown side by side", preview?.problems.length === 0 && preview.channels[0].now?.priceMinor === "18000" && preview.nights[10].free === false && preview.nights[0].after.airbnb.priceMinor === "20000", JSON.stringify(preview?.channels[0]));

// ---- 3. going live ----
fx.dropWrites = true;
const sleepless = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms?: number) => sleepless(f, ms === 2000 ? 1 : ms)) as typeof setTimeout;
const notYet = await setup.goLive(actA, v1);
check("3 if the dates did not arrive nothing is switched on", !notYet.ok && fx.platformSyncs.length === 0 && (await link(v1)).mode === "observe", JSON.stringify(notYet));
fx.dropWrites = false;
const live = await setup.goLive(actA, v1);
globalThis.setTimeout = sleepless;
check("3 the villa goes live on both platforms", live.ok && live.live.length === 2, JSON.stringify(live));
const firstSync = fx.platformSyncs[0]?.availability?.[l1.external_room_type_id];
check("3 the first thing a platform hears is the right calendar", firstSync?.[day(10)] === 0 && firstSync?.[day(12)] === 0 && firstSync?.[day(13)] === 1 && Object.keys(firstSync).length === 500, String(Object.keys(firstSync ?? {}).length));
const avail = () => fx.availability.get(l1.external_room_type_id)!;
const plan = async (channel: string) => (await sql`select external_rate_plan_id from channel_connections where villa_id = ${v1} and channel = ${channel}`)[0].external_rate_plan_id as string;
const rate = async (channel: string, d: string) => fx.restrictions.get(await plan(channel))!.get(d);
check("3 prices are per channel", (await rate("airbnb", day(20)))?.rate === "200.00" && (await rate("booking_com", day(20)))?.stop_sell === false);
await run();

// ---- 4. a booking on one platform closes the others ----
fx.calls = [];
const p1 = l1.external_property_id as string;
fx.revision({ property: p1, code: "BK1" + tag, from: day(30), to: day(33) });
await sql`update channel_transport_accounts set feed_signal_at = now() + interval '1 second' where id = ${acc.id}`;
await run();
const [b1] = await sql`select b.*, g.full_name, g.email from bookings b left join guests g on g.id = b.guest_id where b.source_reference = ${"BK1" + tag}`;
check("4 the booking is in the calendar", b1?.check_in instanceof Date || String(b1?.check_in).startsWith(day(30)), JSON.stringify(b1?.check_in));
check("4 with guest, money and commission", b1?.full_name === "Ann Lee" && Number(b1?.gross_amount) === 600 && Number(b1?.channel_fee_amount) === 90, `${b1?.full_name} ${b1?.gross_amount} ${b1?.channel_fee_amount}`);
check("4 its nights are closed for every platform", avail().get(day(30)) === 0 && avail().get(day(32)) === 0 && avail().get(day(33)) === 1);
check("4 as one request with one range", fx.count("/availability") === 1 && fx.calls.find((c) => c.path === "/availability" && c.method === "POST")!.body!.values.filter((v: { availability: number }) => v.availability === 0).length === 1);
const [rev] = await sql`select * from channel_revisions where external_booking_id = ${"b-BK1" + tag}`;
check("4 stored before it was acknowledged, without the card", rev.acknowledged_at >= rev.received_at && !JSON.stringify(rev.payload).includes("411111") && JSON.stringify(rev.payload).includes("Ann"));
check("4 the payment model of a pay-at-property booking is saved", (await sql`select payment_collected_by from channel_reservations where external_reservation_id = ${"BK1" + tag}`)[0].payment_collected_by === "hotel");

const pull = () => intake.pullChanges(acc.id as string);
const at = (s: number) => new Date(Date.now() + s * 1000).toISOString().replace("Z", "");
fx.revision({ property: p1, code: "BK1" + tag, status: "modified", from: day(31), to: day(35), amount: "800.00", at: at(10) });
await pull(); await run();
check("4 a change of dates frees and closes nights", avail().get(day(30)) === 1 && avail().get(day(34)) === 0 && avail().get(day(35)) === 1);
fx.loseAcks = 1;
fx.revision({ property: p1, code: "BK1" + tag, status: "cancelled", from: day(31), to: day(35), at: at(30) });
await pull(); await pull(); await run();
const states = await sql`select state from channel_revisions where external_booking_id = ${"b-BK1" + tag}`;
check("4 a cancellation frees the nights, even if the first acknowledgement is lost", avail().get(day(31)) === 1 && avail().get(day(34)) === 1 && states.length === 3 && fx.feed.length === 0, states.map((s) => s.state).join());
fx.revision({ property: p1, code: "BK1" + tag, status: "modified", from: day(31), to: day(35), at: at(20) });
await pull();
check("4 an older change that comes late does not bring the booking back", (await sql`select status from bookings where id = ${b1.id}`)[0].status === "cancelled" && (await sql`select count(*)::int as n from channel_revisions where external_booking_id = ${"b-BK1" + tag} and state = 'superseded'`)[0].n === 1);
fx.revision({ property: p1, code: "AB9" + tag, status: "cancelled", from: day(60), to: day(62), at: at(40), ota: "Airbnb" });
fx.revision({ property: p1, code: "AB9" + tag, from: day(60), to: day(62), at: at(35), ota: "Airbnb" });
await pull();
check("4 cancelled before it was even seen: no booking", (await sql`select count(*)::int as n from bookings where source_reference = ${"AB9" + tag} and status <> 'cancelled'`)[0].n === 0);

// ---- 5. double booking ----
await book(A.orgId, v1, day(40), day(43));
await run();
fx.revision({ property: p1, code: "DBL" + tag, from: day(42), to: day(46), ota: "Airbnb" });
await pull(); await run();
const [dbl] = await sql`select * from channel_reservations where external_reservation_id = ${"DBL" + tag}`;
check("5 the second booking is kept, not lost", dbl?.conflict_pending === true && dbl?.conflict_with_booking_id !== null && dbl?.internal_booking_id === null);
check("5 its nights close on the platforms at once", avail().get(day(43)) === 0 && avail().get(day(45)) === 0 && avail().get(day(46)) === 1);
check("5 the manager is told, once", (await alerts("double_booking")).length === 1 && (await sql`select count(*)::int as n from notification_queue where organization_id = ${A.orgId} and title = 'Two bookings for the same nights'`)[0].n === 1);
const svc = await import("../../src/lib/channel-manager/service");
const refused = await svc.resolveConflictByRejectingNew(dbl.id);
await run();
check("5 after the decision the nights open and the alert closes", refused.ok && avail().get(day(45)) === 1 && avail().get(day(42)) === 0 && (await alerts("double_booking")).length === 0);

// The same decisions as the channel manager screen offers them.
loginAs(A);
const open = async (code: string) => (await queries.listChannelConflicts()).find((c) => c.number === code);
await book(A.orgId, v1, day(50), day(53));
fx.revision({ property: p1, code: "KEEP" + tag, from: day(51), to: day(55), ota: "Airbnb" });
await pull(); await run();
const keep = await open("KEEP" + tag);
check("5 the screen shows both sides of a double booking", keep?.platform === "Airbnb" && keep.guest === "Ann Lee" && keep.against?.checkIn === day(50) && keep.own === null, JSON.stringify(keep));
loginAs(B);
check("5 another company neither sees nor decides it", (await queries.listChannelConflicts()).length === 0 && (await actions.resolveChannelConflictAction({ reservationId: keep!.id, decision: "take_theirs" })).ok === false);
loginAs(A);
fx.calls = [];
const kept = await actions.resolveChannelConflictAction({ reservationId: keep!.id, decision: "keep_ours" });
await run();
check("5 keeping ours tells the platform nothing about the guest, and the other nights open again", kept.ok && fx.calls.every((c) => c.method === "GET" || c.path === "/availability" || c.path === "/restrictions") && avail().get(day(54)) === 1 && avail().get(day(50)) === 0 && (await alerts("double_booking")).length === 0, JSON.stringify(kept));
check("5 the decision is in the audit trail", (await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and action = 'channel.conflict.reject_new'`)[0].n >= 1);
const ours = await book(A.orgId, v1, day(56), day(58));
fx.revision({ property: p1, code: "TAKE" + tag, from: day(56), to: day(59), ota: "Airbnb" });
await pull(); await run();
const taken = await actions.resolveChannelConflictAction({ reservationId: (await open("TAKE" + tag))!.id, decision: "take_theirs" });
await run();
check("5 taking the platform's booking cancels ours and puts theirs in", taken.ok && (await sql`select status from bookings where id = ${ours}`)[0].status === "cancelled" && (await sql`select count(*)::int as n from bookings where source_reference = ${"TAKE" + tag} and status = 'confirmed'`)[0].n === 1 && (await alerts("double_booking")).length === 0, JSON.stringify(taken));
// A change of dates that runs into another booking: rejecting it does not cancel what we hold.
await book(A.orgId, v1, day(66), day(68));
fx.revision({ property: p1, code: "MOVE" + tag, from: day(62), to: day(64), at: at(50) });
await pull();
fx.revision({ property: p1, code: "MOVE" + tag, status: "modified", from: day(65), to: day(67), at: at(60) });
await pull(); await run();
const moved = await open("MOVE" + tag);
const rejected = moved && (await actions.resolveChannelConflictAction({ reservationId: moved.id, decision: "keep_ours" }));
const [mr] = await sql`select reservation_state, conflict_pending, internal_booking_id from channel_reservations where id = ${moved?.id ?? null}`;
check("5 a rejected change leaves the booking and its reservation standing", !!rejected?.ok && moved?.own?.checkIn === day(62) && mr.reservation_state !== "cancelled" && !mr.conflict_pending && (await sql`select status from bookings where id = ${mr.internal_booking_id}`)[0].status === "confirmed", JSON.stringify({ moved, mr }));

// ---- 6. outage of an hour ----
fx.calls = []; fx.down = true;
await book(A.orgId, v1, day(70), day(72));
await run();
const [waiting] = await sql`select * from channel_outbox where villa_id = ${v1} and status = 'pending'`;
check("6 during an outage the change waits, with a growing pause", waiting?.attempts === 1 && waiting.next_attempt_at > new Date(Date.now() + 20_000) && waiting.last_error_code === "unreachable", JSON.stringify(waiting?.last_error));
for (let i = 0; i < 9; i++) { await makeDue(); await run(); }
check("6 after eight attempts it is shown to a person", (await sql`select status from channel_outbox where id = ${waiting.id}`)[0].status === "needs_person" && (await alerts("rejected")).length === 1);
fx.down = false;
await sql`update channel_outbox set next_attempt_at = now() where status = 'needs_person'`; // the hour passes
await run();
check("6 when the service is back the queue empties by itself", avail().get(day(70)) === 0 && (await sql`select count(*)::int as n from channel_outbox where villa_id = ${v1} and status in ('pending', 'needs_person')`)[0].n === 0 && (await alerts("rejected")).length === 0);
fx.busySeconds = 45;
await book(A.orgId, v1, day(74), day(76));
await run();
const [busy] = await sql`select attempts, next_attempt_at from channel_outbox where villa_id = ${v1} and status = 'pending'`;
const pause = (new Date(busy.next_attempt_at).getTime() - Date.now()) / 1000;
check("6 asked to wait 45 seconds, it waits and does not count it", busy.attempts === 0 && pause > 40 && pause <= 46, String(pause));
fx.busySeconds = 0; await makeDue(); await run();

// ---- 7. a refused price ----
fx.minRate = 50;
await sql`insert into villa_rate_overrides (organization_id, villa_id, stay_date, nightly_rate_minor, currency) values (${A.orgId}, ${v1}, ${day(80)}, 1000, 'USD')`;
await run();
loginAs(A);
let status = await queries.getDeliveryStatus();
const row = () => status.villas.find((v) => v.villaId === v1)!;
check("7 a refused price waits for a person with the reason", row().needsPerson === 1 && /too low/.test(row().problems.join()) && (await alerts("rejected")).length === 1, JSON.stringify(row().problems));
await run();
check("7 it is not sent again and again", (await sql`select count(*)::int as n from channel_outbox where villa_id = ${v1} and status = 'needs_person'`)[0].n === 1);
await sql`update villa_rate_overrides set nightly_rate_minor = 9000 where villa_id = ${v1}`;
await run();
status = await queries.getDeliveryStatus();
check("7 a corrected price settles it", row().needsPerson === 0 && (await rate("airbnb", day(80)))?.rate === "90.00" && (await alerts("rejected")).length === 0);
check("7 the status names no delivery service", !/channex/i.test(JSON.stringify(status)));
fx.minRate = 1;

// ---- 8. rules, minimum stay, closed dates, no price ----
const [rs] = await sql`select id from pricing_rule_sets where villa_id = ${v1}`;
fx.calls = [];
await sql.begin(async (t) => {
  await t`insert into pricing_channel_rules (rule_set_id, channel_key, modifier_type, modifier_value_numeric, status) values (${rs.id}, 'booking', 'percent', 0.15, 'active')`;
  await t`insert into pricing_min_stay_rules (rule_set_id, name, starts_on, ends_on, min_los, priority, status) values (${rs.id}, 'High season', ${day(100)}, ${day(110)}, 5, 1, 'active')`;
  await t`insert into pricing_stop_sell_rules (rule_set_id, name, starts_on, ends_on, reason, channel_key, status) values (${rs.id}, 'Airbnb off', ${day(120)}, ${day(121)}, 'manual', 'airbnb', 'active')`;
});
await run();
check("8 a channel's own markup reaches only that channel", (await rate("booking_com", day(90)))?.rate === "230.00" && (await rate("airbnb", day(90)))?.rate === "200.00");
check("8 minimum stay and closed dates arrive", (await rate("airbnb", day(105)))?.min_stay_arrival === 5 && (await rate("airbnb", day(120)))?.stop_sell === true && (await rate("booking_com", day(120)))?.stop_sell === false);
check("8 closed for one channel is not 'taken' for all", avail().get(day(120)) === 1);
check("8 several rules changed together are one request", fx.count("/restrictions") === 1, String(fx.count("/restrictions")));
check("8 a taken night still has its real price", (await rate("airbnb", day(70)))?.rate === "200.00");
await sql`update pricing_rule_sets set status = 'paused' where id = ${rs.id}`;
await run();
check("8 without prices the nights are closed, not sold at an old price", (await rate("airbnb", day(90)))?.stop_sell === true && (await alerts("no_prices")).length === 1);
await sql`update pricing_rule_sets set status = 'active' where id = ${rs.id}`;
await run();
check("8 with prices back they open", (await rate("airbnb", day(90)))?.stop_sell === false && (await alerts("no_prices")).length === 0);

// ---- 9. emergency stop ----
const quiet = async (scope: Parameters<typeof setup.setStopped>[1], from: number, name: string) => {
  await setup.setStopped(actA, scope, true);
  fx.calls = [];
  await book(A.orgId, v1, day(from), day(from + 2));
  await run();
  const silent = fx.count("/availability") + fx.count("/restrictions") === 0;
  await setup.setStopped(actA, scope, false);
  await run();
  check(`9 stop for ${name}: silence, then nothing is lost`, silent && avail().get(day(from)) === 0);
};
await quiet({ kind: "company" }, 130, "the company");
await quiet({ kind: "villa", villaId: v1 }, 134, "a villa");
await setup.setStopped(actA, { kind: "channel", connectionId: connA }, true);
await sql`update pricing_rule_sets set base_rate_minor = 21000 where id = ${rs.id}`;
await book(A.orgId, v1, day(138), day(140));
await run();
check("9 stop for a channel: its prices stand still, the others move, dates still close", (await rate("airbnb", day(90)))?.rate === "200.00" && (await rate("booking_com", day(90)))?.rate === "241.50" && avail().get(day(138)) === 0);
await setup.setStopped(actA, { kind: "channel", connectionId: connA }, false);
await run();
check("9 resumed, the channel catches up", (await rate("airbnb", day(90)))?.rate === "210.00");
const v3 = await mkVilla(A.orgId, "STOPPED");
await readyToSell(A.orgId, v3);
await setup.linkVilla(actA, v3);
const c3 = await setup.startConnection(actA, { villaId: v3, channel: "booking_com", platformPropertyId: "6519420", publicUrl: "" });
await setup.setStopped(actA, { kind: "villa", villaId: v3 }, true);
check("9 a stopped villa cannot be switched on", c3.ok && (await setup.goLiveProblems(actA, v3)).includes("Sending is stopped for this villa.") && !(await setup.goLive(actA, v3)).ok);
loginAs(A);
const signals = await import("../../src/features/attention/attention-signals");
const inbox = await signals.collectAttentionItems(A.orgId);
const openNow = (await sql`select count(*)::int as n from channel_alerts where organization_id = ${A.orgId} and resolved_at is null`)[0].n;
await setup.setStopped(actA, { kind: "villa", villaId: v3 }, false);
await run();
check("9 open channel alerts are in the attention inbox, for their company only", !inbox.failedSources.includes("channel_alert") && inbox.items.filter((i) => i.kind === "channel_alert").length === openNow && (await signals.collectAttentionItems(B.orgId)).items.every((i) => i.kind !== "channel_alert"), String(openNow));
check("9 another company cannot stop this villa", (await setup.setStopped(actB, { kind: "villa", villaId: v1 }, true)).ok === false && (await setup.setStopped(actB, { kind: "channel", connectionId: connA }, true)).ok === false);

// ---- 10. daily check ----
avail().set(day(150), 0);
fx.restrictions.get(await plan("airbnb"))!.get(day(151))!.rate = "1.00";
fx.calls = [];
await worker.compareNextVilla((await import("../../src/lib/channel-manager/delivery/accounts")).openTransport, v1);
await run();
const patch = fx.calls.filter((c) => c.method === "POST" && c.path === "/availability").flatMap((c) => c.body!.values);
check("10 the daily check repairs what was changed elsewhere", avail().get(day(150)) === 1 && (await rate("airbnb", day(151)))?.rate === "210.00");
check("10 and sends only the difference", patch.length === 1 && patch[0].date_from === day(150) && patch[0].date_to === day(150), JSON.stringify(patch));
check("10 and says so", (await alerts("drift")).length === 1);

// ---- 11. calendar link replaced by the real connection ----
const v2 = await mkVilla(A.orgId, "RICE");
await sql`insert into booking_channels (key, name, type) values ('airbnb', 'Airbnb', 'ota') on conflict do nothing`;
const [air] = await sql`select id from booking_channels where key = 'airbnb'`;
const [feed] = await sql`insert into channel_calendar_feeds (organization_id, villa_id, booking_channel_id, feed_name, feed_url) values (${A.orgId}, ${v2}, ${air.id}, 'Airbnb', 'https://x.test/a.ics') returning id`;
const [ev] = await sql`insert into channel_calendar_events (organization_id, feed_id, external_uid, check_in, check_out, status) values (${A.orgId}, ${feed.id}, 'u1', ${day(20)}, ${day(23)}, 'active') returning id`;
const engine = await import("../../src/features/integrations/calendar-sync/sync-engine");
await engine.reconcileEventBlock(ev.id);
await setup.linkVilla(actA, v2);
await readyToSell(A.orgId, v2);
const c2 = await setup.startConnection(actA, { villaId: v2, channel: "airbnb", publicUrl: "" });
check("11 the same platform account serves the second villa", c2.ok && c2.listings?.length === 2);
const c2id = c2.ok ? c2.connectionId : "";
check("11 one listing cannot be two villas", (await setup.chooseListing(actA, { connectionId: c2id, listingId: "L1" })).ok === false);
await setup.chooseListing(actA, { connectionId: c2id, listingId: "L2" });
const pv2 = await queries.getGoLivePreview(v2);
check("11 nights closed on the platform today are shown", pv2?.channels[0].closedNow?.join() === [day(20), day(21), day(22)].join());
const live2 = await setup.goLive(actA, v2);
const l2 = await link(v2);
check("11 going live pauses the calendar link and keeps its nights closed", live2.ok && (await sql`select status from channel_calendar_feeds where id = ${feed.id}`)[0].status === "paused" && fx.availability.get(l2.external_room_type_id)!.get(day(21)) === 0, JSON.stringify(live2));
check("11 the link cannot be switched on again", await setup.isConnectedDirectly(A.orgId, v2, air.id));
fx.revision({ property: l2.external_property_id, code: "HM1" + tag, from: day(20), to: day(23), ota: "Airbnb" });
await pull(); await run();
check("11 the real booking takes the place of its calendar copy, not a conflict", (await sql`select count(*)::int as n from bookings where source_reference = ${"HM1" + tag} and status = 'confirmed'`)[0].n === 1 && (await alerts("double_booking")).length === 0 && fx.availability.get(l2.external_room_type_id)!.get(day(21)) === 0);

// ---- 12. unknown listing, two companies, two workers ----
fx.revision({ property: "11111111-0000-0000-0000-000000000000", code: "UNK" + tag, from: day(50), to: day(52) });
await pull();
check("12 a booking of an unknown listing is kept and reported", (await sql`select state from channel_revisions where external_booking_id = ${"b-UNK" + tag}`)[0].state === "unmapped" && (await alerts("unmapped_booking")).length === 1);
loginAs(B);
const other = await queries.getDeliveryStatus();
check("12 another company sees nothing of it", !other.connected && other.villas.length === 0 && (await queries.getGoLivePreview(v1)) === null);
const denied = await actions.goLiveAction(v1);
check("12 nor can it switch the villa on", denied.ok === false);
loginAs(A);
for (let i = 0; i < 12; i++) await book(A.orgId, i % 2 ? v1 : v2, day(200 + i * 3), day(202 + i * 3));
fx.calls = [];
await Promise.all([dispatcher.dispatchDue({ until: Date.now() + 10_000 }), dispatcher.dispatchDue({ until: Date.now() + 10_000 }), intake.pullChanges(acc.id as string), intake.pullChanges(acc.id as string)]);
check("12 two workers do not send a villa twice", fx.count("/availability") === 2, String(fx.count("/availability")));
check("12 leases are released", (await sql`select count(*)::int as n from channel_villa_links where lease_until is not null`)[0].n === 0);

// ---- 12b. what an independent review found ----
const v4 = await mkVilla(A.orgId, "LAVA4");
await readyToSell(A.orgId, v4);
const legacy = (await sql`insert into channel_connections (organization_id, villa_id, channel, external_property_id, status, credentials) values (${A.orgId}, ${v4}, 'agoda', 'old-1', 'active', '{}'::jsonb) returning id`)[0].id as string;
await setup.linkVilla(actA, v4);
const over = await setup.startConnection(actA, { villaId: v4, channel: "agoda", platformPropertyId: "6519420", publicUrl: "" });
const [untouched] = await sql`select transport_account_id, external_property_id from channel_connections where id = ${legacy}`;
check("12b an older working connection is not taken over", !over.ok && untouched.transport_account_id === null && untouched.external_property_id === "old-1", JSON.stringify(over));
await sql`delete from channel_connections where id = ${legacy}`;
const c4 = await setup.startConnection(actA, { villaId: v4, channel: "booking_com", platformPropertyId: "6519420", publicUrl: "" });
await sql`update channel_connections set platform_listing = ${sql.json({ propertyNumber: "777", listing: { id: "1002", title: "Lava", rates: [{ id: "501", title: "Std", settings: {} }] }, rateId: "501" })} where id = ${c4.ok ? c4.connectionId : ""}`;
const l3 = () => link(v4);
fx.loseActivation = true;
const lostAnswer = await setup.goLive(actA, v4);
check("12b switched on but the answer was lost: we ask, and count it as live", lostAnswer.ok && (await l3()).mode === "live", JSON.stringify(lostAnswer));
await sql`update channel_connections set status = 'connecting', external_channel_id = null where id = ${c4.ok ? c4.connectionId : ""}`;
await sql`update channel_villa_links set mode = 'observe' where villa_id = ${v4}`;
fx.loseActivation = true; fx.downAfterActivation = true;
const unsure = await setup.goLive(actA, v4);
fx.down = false; fx.downAfterActivation = false;
check("12b nobody can say whether it is on: the villa keeps sending", !unsure.ok && (await l3()).mode === "live" && (await l3()).lease_until === null, JSON.stringify(unsure));
await book(A.orgId, v4, day(50), day(52));
await run();
check("12b so a taken night still closes there", fx.availability.get((await l3()).external_room_type_id)!.get(day(50)) === 0);
const again = await setup.goLive(actA, v4);
check("12b pressing again finishes it without linking twice", again.ok && (await sql`select status from channel_connections where id = ${c4.ok ? c4.connectionId : ""}`)[0].status === "active", JSON.stringify(again));
await sql`update channel_villa_links set lease_token = gen_random_uuid(), lease_until = now() + interval '2 seconds' where villa_id = ${v4}`;
const held = Date.now();
await setup.goLive(actA, v4);
check("12b going live waits for the worker", Date.now() - held > 1_400);

fx.datesFail = true; fx.calls = [];
await book(A.orgId, v4, day(56), day(58));
await sql`insert into villa_rate_overrides (organization_id, villa_id, stay_date, nightly_rate_minor, currency) values (${A.orgId}, ${v4}, ${day(56)}, 9900, 'USD')`;
await run(); await run();
check("12b while dates do not arrive, prices wait too", fx.count("/restrictions") === 0 && fx.count("/availability") === 1, `${fx.count("/restrictions")} ${fx.count("/availability")}`);
fx.datesFail = false; await makeDue(); await run(); await makeDue(); await run();
check("12b then both arrive", fx.availability.get((await l3()).external_room_type_id)!.get(day(56)) === 0 && (await sql`select count(*)::int as n from channel_outbox where villa_id = ${v4} and status = 'pending'`)[0].n === 0);

check("12b one key cannot serve two companies", (await setup.saveAccount(actB, { apiKey: fx.key, environment: "staging", publicUrl: null })).ok === false);
const [broken] = await sql`insert into channel_transport_accounts (organization_id, provider, environment, credentials) values (${B.orgId}, 'channex', 'staging', '{"broken":true}'::jsonb) returning id`;
const p3 = (await l3()).external_property_id as string;
fx.revision({ property: p3, code: "OTH" + tag, from: day(64), to: day(66) });
await sql`update channel_transport_accounts set feed_signal_at = now() + interval '1 second' where id = ${acc.id}`;
await run();
check("12b one company's unreadable key does not stop the others", (await sql`select status from channel_transport_accounts where id = ${broken.id}`)[0].status === "error" && (await sql`select count(*)::int as n from bookings where source_reference = ${"OTH" + tag}`)[0].n === 1);
await sql`delete from channel_transport_accounts where id = ${broken.id}`;

const { DrizzleQueryError } = await import("drizzle-orm/errors");
const { safeErrorText } = await import("../../src/lib/channel-manager/delivery/transport");
check("12b a failed query does not put guest details into logs", !safeErrorText(new DrizzleQueryError("insert", ["ann@guest.test"], new Error("duplicate key"))).includes("ann@"));

// keep ours on a change of dates, then the hourly sweep
await book(A.orgId, v4, day(70), day(73));
fx.revision({ property: p3, code: "OTH" + tag, status: "modified", from: day(69), to: day(71), at: at(60) });
await pull();
const [shifted] = await sql`select id from channel_reservations where external_reservation_id = ${"OTH" + tag}`;
await svc.resolveConflictByRejectingNew(shifted.id);
await svc.detectAndFlagConflicts();
const [after] = await sql`select conflict_pending, check_in::text as f from channel_reservations where id = ${shifted.id}`;
check("12b a decision is not undone by the hourly check", after.conflict_pending === false && after.f.startsWith(day(64)), JSON.stringify(after));

// two neighbouring stays that the calendar link had joined
const [bk] = await sql`insert into booking_channels (key, name, type) values ('booking', 'Booking.com', 'ota') on conflict (key) do update set name = excluded.name returning id`;
const [f3] = await sql`insert into channel_calendar_feeds (organization_id, villa_id, booking_channel_id, feed_name, feed_url, status) values (${A.orgId}, ${v4}, ${bk.id}, 'Booking', 'https://x.test/b.ics', 'active') returning id`;
const [e3] = await sql`insert into channel_calendar_events (organization_id, feed_id, external_uid, check_in, check_out, status) values (${A.orgId}, ${f3.id}, 'j1', ${day(80)}, ${day(90)}, 'active') returning id`;
await engine.reconcileEventBlock(e3.id);
await sql`update channel_calendar_feeds set status = 'paused' where id = ${f3.id}`;
fx.revision({ property: p3, code: "MID" + tag, from: day(83), to: day(86) });
await pull(); await run();
const spans = (await setup.leftoverNights(A.orgId)).filter((b) => b.villaId === v4);
check("12b a real booking takes only its nights out of a joined period", (await sql`select count(*)::int as n from bookings where source_reference = ${"MID" + tag} and status = 'confirmed'`)[0].n === 1 && spans.map((b) => `${b.from}/${b.to}`).join() === `${day(80)}/${day(83)},${day(86)}/${day(90)}`, JSON.stringify(spans));
const roomOf3 = fx.availability.get((await l3()).external_room_type_id)!;
check("12b the rest stays closed", roomOf3.get(day(81)) === 0 && roomOf3.get(day(88)) === 0);
check("12b another company cannot open them", (await setup.openLeftoverNights(actB, spans[1].blockId)).ok === false);
await setup.openLeftoverNights(actA, spans[1].blockId); await run();
check("12b a person can open what nobody booked", roomOf3.get(day(88)) === 1 && roomOf3.get(day(81)) === 0);

const old = await import("../../src/lib/channel-manager/actions");
loginAs(A);
const oldPause = await old.updateChannelConnectionStatus({ connectionId: c4.ok ? c4.connectionId : "", status: "paused" }).catch((e) => ({ ok: false, error: String(e) }));
check("12b the older controls leave direct connections alone", oldPause.ok === false && (await sql`select status from channel_connections where id = ${c4.ok ? c4.connectionId : ""}`)[0].status === "active", JSON.stringify(oldPause));

// ---- 13. webhook ----
const route = await import("../../src/app/api/webhooks/channel-delivery/[accountId]/route");
const { NextRequest } = await import("next/server");
const hook = (secret: string) => route.POST(new NextRequest("https://x.test", { method: "POST", headers: { "x-arconique-signal": secret } }), { params: Promise.resolve({ accountId: acc.id as string }) });
check("13 a signal without the secret is refused", (await hook("nope")).status === 401);

// ---- 14. speed ----
const until = Date.now() + 25_000;
const loop = worker.runDelivery({ budgetMs: 25_000 });
for (let i = 0; Date.now() < until - 9_000; i++) {
  await book(A.orgId, i % 2 ? v1 : v2, day(300 + (i % 60) * 3), day(301 + (i % 60) * 3)).catch(() => null);
  await new Promise((r) => setTimeout(r, 250));
}
await loop;
const [sp] = await sql`select count(*)::int as n, count(*) filter (where finished_at - created_at <= interval '60 seconds')::int as fast, round(max(extract(epoch from finished_at - created_at)))::int as worst from channel_outbox where created_at > now() - interval '30 seconds' and kind = 'availability' and status = 'sent'`;
const [left] = await sql`select count(*)::int as n from channel_outbox where status = 'pending'`;
check("14 changes leave within a minute", sp.n >= 30 && sp.fast / sp.n >= 0.95 && left.n === 0, JSON.stringify({ ...sp, left: left.n }));
check("no request carried a card or left for another address", !JSON.stringify(fx.calls).includes("411111"));
await done();
