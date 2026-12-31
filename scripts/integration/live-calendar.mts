// The working calendar: night settings, bulk edit, undo, blocks, moving bookings, two companies.
//   PERF=1 adds 100 villas and measures the 90-day board.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

const A = await import("../../src/features/calendar/actions");
const { loadCalendarBoard } = await import("../../src/features/calendar/board");
const { FLAG } = await import("../../src/features/calendar/board-types");
const { lastChange } = await import("../../src/features/calendar/changes");
const { quoteDynamicStay, quoteDynamicCalendar } = await import("../../src/features/dynamic-pricing/services");
const { deleteVillaRateOverrideAction, upsertVillaRateOverrideAction } = await import("../../src/features/dynamic-pricing/actions");
const { extendBookingStayAction } = await import("../../src/features/bookings/detail-actions");
const { desiredRates } = await import("../../src/lib/channel-manager/delivery/desired");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const M = await makeOrg("LCA", "management");
const O = await makeOrg("LCB", "management");
const H = await makeOrg("LCH", "management", ["housekeeper"]);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const project = async (org: string, name: string) =>
  (await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${name.toLowerCase() + tag}, ${name}, 'Bali') returning id`)[0].id as string;
const villa = async (p: string, code: string) =>
  (await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p}, (select id from asset_types limit 1), ${code}, ${code.toLowerCase() + tag}, ${code}, 2, 'ready') returning id`)[0].id as string;
const p1 = await project(M.orgId, "Sea");
const [v1, v2, v3, v4] = [await villa(p1, "S1"), await villa(p1, "S2"), await villa(p1, "S3"), await villa(p1, "S4")];
const pO = await project(O.orgId, "Other");
const foreign = await villa(pO, "X1");
const rules = async (org: string, v: string, base: number, currency = "USD", extra: { min?: number } = {}) =>
  (await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, min_rate_minor, currency, status) values (${org}, ${v.slice(0, 8) + tag}, 'Rules', 'villa', ${v}, ${base}, ${extra.min ?? null}, ${currency}, 'active') returning id`)[0].id as string;
const r1 = await rules(M.orgId, v1, 20000, "USD", { min: 10000 });
await rules(M.orgId, v2, 30000);
await rules(M.orgId, v3, 25_000_000_00 / 10, "IDR");
await rules(O.orgId, foreign, 50000);
await sql`insert into pricing_day_of_week_rules (organization_id, rule_set_id, weekday, modifier_type, modifier_value_numeric, status) select ${M.orgId}, ${r1}, w, 'percent', 0.2, 'active' from generate_series(5, 6) w`;
await sql`insert into pricing_min_stay_rules (organization_id, rule_set_id, name, min_los, status) values (${M.orgId}, ${r1}, 'Base', 2, 'active')`;
const chan = async (key: string, name: string, type: string) =>
  (await sql`insert into booking_channels (key, name, type) values (${key}, ${name}, ${type}) on conflict (key) do update set name = excluded.name returning id`)[0].id as string;
const direct = await chan("direct", "Direct", "direct");
const airbnb = await chan("airbnb", "Airbnb", "ota");
let n = 0;
const booking = async (v: string, from: number, to: number, o: { status?: string; gross?: string; channel?: string; currency?: string } = {}) =>
  (await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount, channel_id) values (${M.orgId}, ${v}, ${"LC" + tag + ++n}, ${o.status ?? "confirmed"}, ${day(from)}, ${day(to)}, ${to - from}, ${o.currency ?? "USD"}, ${o.gross ?? "1000.00"}, ${o.channel ?? direct}) returning id`)[0].id as string;

loginAs(M);
const sel = (ids: string[], from: number, to: number, weekdays?: number[]) => ({ villaIds: ids, from: day(from), to: day(to), weekdays });
const change = async (selection: ReturnType<typeof sel>, c: object) => {
  const p = await A.previewNightsAction({ selection, change: c });
  if (!p.ok) return { p, a: null };
  return { p, a: await A.applyNightsAction({ selection, change: c, fingerprint: p.preview.fingerprint }) };
};
const board = async (org = M.orgId) => loadCalendarBoard({ organizationId: org, from: day(0), to: day(40) });
const quote = (v: string, a: number, b: number) => quoteDynamicStay({ villaId: v, checkIn: day(a), checkOut: day(b), channelKey: "direct", organizationId: M.orgId });

// --- 1. reading
let b = await board();
check("only own villas, in order", b.villas.map((v) => v.code).join() === "S1,S2,S3,S4");
check("every night has a price, a minimum and a reason", b.nights[v1].price.length === 40 && b.nights[v1].minStay[0] === 2 && b.nights[v1].why.every((w) => !!b.reasons[w]));
check("the reason of a weekend price is readable", b.reasons.some((r) => /^Friday \+20%$/.test(r)), b.reasons.join(" | "));
check("a villa without rules says so", b.villas[3].currency === null && b.nights[v4].price[0] === null && b.reasons[b.nights[v4].why[0]] === "No price rules for this villa");

// --- 2. bulk change
const week = await change(sel([v1, v2], 10, 17), { price: { set: 45000 }, minStay: 3 });
check("a week for two villas: 14 nights counted and written", week.p.ok && week.p.preview.changed === 14 && week.p.preview.villas === 2 && week.a!.ok === true, JSON.stringify(week));
b = await board();
check("the calendar shows it", b.nights[v2].price[10] === 45000 && b.nights[v2].minStay[16] === 3 && b.nights[v2].price[17] === 30000 && b.reasons[b.nights[v2].why[10]] === "Set by hand" && (b.nights[v2].flags[10] & FLAG.typedPrice) > 0);
const q = await quote(v2, 10, 13);
check("a guest gets the same price", q.stay.available && q.stay.totalMinor === 135000n);
check("a shorter stay is refused by the typed minimum", (await quote(v2, 10, 12)).stay.reason === "min_los");
check("the change is audited", (await sql`select count(*)::int as n from audit_events where organization_id = ${M.orgId} and action = 'calendar.nights'`)[0].n === 1);
const again = await A.previewNightsAction({ selection: sel([v1, v2], 10, 17), change: { price: { set: 45000 } } });
check("the same change again changes nothing", again.ok && again.preview.changed === 0);
check("only chosen weekdays", await (async () => { const p = await A.previewNightsAction({ selection: sel([v1], 0, 14, [6, 7]), change: { closed: true } }); return p.ok && p.preview.nights === 4; })());
const pct = await change(sel([v1, v3], 20, 21), { price: { percent: 10 } });
b = await board();
check("percent works across currencies, rupiah in thousands", pct.a!.ok && b.nights[v3].price[20] === 275_000_000, String(b.nights[v3].price[20]));
check("one amount for two currencies is refused", !(await change(sel([v1, v3], 21, 22), { price: { set: 100 } })).p.ok);
const low = await A.previewNightsAction({ selection: sel([v1], 21, 22), change: { price: { set: 5000 } } });
check("a price under the lowest allowed is announced", low.ok && low.preview.warnings.some((w) => /lowest or highest/.test(w)));
check("a villa without rules cannot get a price, but can be closed", !(await change(sel([v4], 21, 22), { price: { set: 100 } })).p.ok && (await change(sel([v4], 21, 22), { closed: true })).a!.ok);
check("past nights are not touched", !(await change(sel([v1], -5, -1), { closed: true })).p.ok);
const half = await A.previewNightsAction({ selection: sel([v1], -5, 1), change: { closed: true } });
check("a period that began in the past counts from today", half.ok && half.preview.nights === 1);

// --- 3. closures
await change(sel([v2], 25, 26), { closedToArrival: true });
await change(sel([v2], 28, 29), { closedToDeparture: true });
await change(sel([v2], 30, 31), { closed: true });
check("no arrival on a closed day, but staying over it is fine", (await quote(v2, 25, 27)).stay.reason === "closed_to_arrival" && (await quote(v2, 24, 27)).stay.available);
check("no departure on a closed day", (await quote(v2, 26, 28)).stay.reason === "closed_to_departure" && (await quote(v2, 26, 29)).stay.available);
check("a closed night is not sold", !(await quote(v2, 29, 32)).stay.available);
const cal = await quoteDynamicCalendar({ villaId: v2, startDate: day(25), days: 10, organizationId: M.orgId });
check("the old price calendar still shows every night", cal.cells.length === 10 && cal.cells[0].available && !cal.cells[5].available);
await deleteVillaRateOverrideAction(v2, day(10));
b = await board();
check("removing a price pin keeps the minimum stay", b.nights[v2].price[10] === 30000 && b.nights[v2].minStay[10] === 3);

// --- 4. channels
const [acc] = await sql`insert into channel_transport_accounts (organization_id, provider, environment, credentials) values (${M.orgId}, 'channex', 'staging', '{}') returning id`;
await sql`insert into channel_villa_links (organization_id, villa_id, account_id, external_property_id, external_room_type_id, currency) values (${M.orgId}, ${v2}, ${acc.id}, 'p', 'r', 'USD')`;
await sql`delete from channel_outbox where villa_id = ${v2}`;
await change(sel([v1, v2], 50, 80), { price: { set: 60000 }, closedToArrival: true });
const out = await sql`select villa_id, date_from::text as f, date_to::text as t from channel_outbox where organization_id = ${M.orgId}`;
check("30 nights of a connected villa make one message", out.length === 1 && out[0].f === day(50) && out[0].t === day(80), JSON.stringify(out));
const wanted = await desiredRates({ unit: { villaId: v2, organizationId: M.orgId, salesTypeId: null }, currency: "USD", channels: ["airbnb"] }, { from: day(50), to: day(51) });
check("closed arrivals reach the platforms", wanted.byChannel.get("airbnb")![0].closedToArrival && wanted.byChannel.get("airbnb")![0].priceMinor === 60000n);

// --- 5. undo
const who = { organizationId: M.orgId, userId: M.userId };
const last = (await lastChange(who))!;
const undone = await A.undoCalendarChangeAction({ id: last.id });
b = await loadCalendarBoard({ organizationId: M.orgId, from: day(50), to: day(80) });
check("undo restores every night and offers the previous change", undone.ok && b.nights[v2].price.every((p) => p === 30000) && b.nights[v2].flags.every((f) => f === 0) && undone.next !== null && undone.next.id !== last.id, JSON.stringify(undone));
check("undo cannot run twice", !(await A.undoCalendarChangeAction({ id: last.id })).ok);
const mine = await change(sel([v1], 60, 63), { price: { set: 77700 } });
await upsertVillaRateOverrideAction(v1, day(61), 88800);
const late = await A.undoCalendarChangeAction({ id: (mine.a as { undo: { id: string } }).undo.id });
check("undo never overwrites a later edit", !late.ok && /changed again/.test((late as { error: string }).error) && (await sql`select nightly_rate_minor::text as p from villa_rate_overrides where villa_id = ${v1} and stay_date = ${day(61)}`)[0].p === "88800");
const stale = await A.previewNightsAction({ selection: sel([v1], 64, 66), change: { price: { set: 100_00 } } });
await upsertVillaRateOverrideAction(v1, day(64), 99900);
check("a preview that went stale is not saved", stale.ok && !(await A.applyNightsAction({ selection: sel([v1], 64, 66), change: { price: { set: 100_00 } }, fingerprint: stale.preview.fingerprint })).ok);

// --- 6. blocks
await booking(v2, 5, 8);
const bad = await A.createBlocksAction({ villaIds: [v1, v2], from: day(6), to: day(7), blockType: "maintenance_block", title: "Pool repair" });
check("a block over a guest is refused for all villas", !bad.ok && (await sql`select count(*)::int as n from villa_calendar_blocks where organization_id = ${M.orgId}`)[0].n === 0);
const blk = await A.createBlocksAction({ villaIds: [v1, v3], from: day(6), to: day(8), blockType: "maintenance_block", title: "Pool repair" });
b = await board();
const shown = b.stays.filter((s) => s.kind === "block");
check("two blocks appear with their own title", blk.ok && shown.length === 2 && shown[0].label === "Pool repair" && shown[0].removable === true && shown[0].from === day(6) && shown[0].to === day(8));
const rm = await A.removeBlockAction({ blockId: shown[0].id });
const back = await A.undoCalendarChangeAction({ id: (rm as { undo: { id: string } }).undo.id });
check("a removed block comes back", rm.ok && back.ok && (await board()).stays.filter((s) => s.kind === "block").length === 2);
const rm2 = await A.removeBlockAction({ blockId: shown[0].id });
await booking(shown[0].villaId, 6, 8, shown[0].villaId === v3 ? { currency: "IDR" } : {});
check("not over a guest who booked meanwhile", !(await A.undoCalendarChangeAction({ id: (rm2 as { undo: { id: string } }).undo.id })).ok);

// --- 7. moving bookings
const old = await quote(v1, 30, 33), nu = await quote(v1, 34, 38);
const bk = await booking(v1, 30, 33);
const [task] = await sql`insert into operation_tasks (organization_id, task_code, title, category, source, villa_id, booking_id, scheduled_for, due_at, status) values (${M.orgId}, ${"T" + tag}, 'Clean', 'housekeeping', 'booking', ${v1}, ${bk}, ${day(33)}, now(), 'open') returning id`;
const at = (v: string, a: number, c: number) => ({ villaId: v, checkIn: day(a), checkOut: day(c) });
const plan = await A.planMoveAction({ bookingId: bk, to: at(v1, 34, 38) });
check("the price difference comes from the calendar", plan.ok && plan.plan.suggestedTotalMinor === 100000 + Number(nu.stay.totalMinor - old.stay.totalMinor), JSON.stringify(plan));
const moved = await A.moveBookingAction({ bookingId: bk, to: at(v1, 34, 38), expected: at(v1, 30, 33), totalMinor: 123456 });
const [row] = await sql`select check_in::text as i, check_out::text as o, nights, gross_amount::text as g, net_expected_amount::text as net from bookings where id = ${bk}`;
check("the booking moves with its new total", moved.ok && row.i === day(34) && row.o === day(38) && row.nights === 4 && row.g === "1234.56" && row.net === "1234.56", JSON.stringify([moved, row]));
check("its open cleaning follows", moved.ok && moved.tasksMoved === 1 && (await sql`select scheduled_for::text as d from operation_tasks where id = ${task.id}`)[0].d === day(38));
check("a stale move is refused", !(await A.moveBookingAction({ bookingId: bk, to: at(v1, 40, 44), expected: at(v1, 30, 33), totalMinor: null })).ok);
await booking(v2, 34, 36);
const clash = await A.planMoveAction({ bookingId: bk, to: at(v2, 34, 38) });
check("a taken villa is refused in plain words", !clash.ok && /already booked/.test(clash.error));
const race = await Promise.all([1, 2].map(async (k) => A.moveBookingAction({ bookingId: await booking(v4, 100 + k * 10, 102 + k * 10), to: at(v4, 150, 153), expected: at(v4, 100 + k * 10, 102 + k * 10), totalMinor: null })));
check("two bookings dragged to the same nights: one wins", race.filter((r) => r.ok).length === 1, JSON.stringify(race));
const inHouse = await booking(v4, -1, 2, { status: "checked_in" });
check("a guest in the villa: only the check-out moves", !(await A.planMoveAction({ bookingId: inHouse, to: at(v4, 1, 4) })).ok && (await A.planMoveAction({ bookingId: inHouse, to: at(v4, -1, 4) })).ok);
const [conn] = await sql`insert into channel_connections (organization_id, villa_id, channel, status, external_property_id) values (${M.orgId}, ${v2}, 'airbnb', 'active', 'x') returning id`;
const ota = await booking(v2, 38, 39, { channel: airbnb });
await sql`insert into channel_reservations (organization_id, channel_connection_id, external_reservation_id, raw_payload, internal_booking_id, check_in, check_out, currency, reservation_created_at) values (${M.orgId}, ${conn.id}, ${"R" + tag}, '{}', ${ota}, ${day(38)}, ${day(39)}, 'USD', now())`;
const otaTry = await A.planMoveAction({ bookingId: ota, to: at(v2, 37, 39) });
b = await board();
check("a platform booking stays and says why", !otaTry.ok && /Airbnb/.test(otaTry.error) && /Airbnb/.test(b.stays.find((s) => s.id === ota)!.locked ?? ""));
const f = new FormData(); f.set("checkOut", day(40));
check("nor can it be extended from its own page", !(await extendBookingStayAction(ota, f)).ok);
f.set("checkOut", day(39));
check("a direct booking can, and keeps its price", (await extendBookingStayAction(bk, f)).ok && (await sql`select gross_amount::text as g, nights from bookings where id = ${bk}`)[0].g === "1234.56");
const free = await A.freeVillasAction({ from: day(34), to: day(36) });
check("free villas for dates", free.ok && !free.villaIds.includes(v1) && !free.villaIds.includes(v2) && free.villaIds.includes(v3));

// --- 8. another company, a role without rights
loginAs(O);
check("another company sees only its own", (await loadCalendarBoard({ organizationId: O.orgId, from: day(0), to: day(40) })).villas.map((v) => v.code).join() === "X1");
check("and cannot change, block, move or undo", !(await change(sel([v1], 70, 71), { closed: true })).p.ok && !(await A.createBlocksAction({ villaIds: [v1], from: day(70), to: day(71), blockType: "inspection", title: "xx" })).ok && !(await A.planMoveAction({ bookingId: bk, to: at(foreign, 70, 72) })).ok && !(await A.moveBookingAction({ bookingId: bk, to: at(foreign, 70, 72), expected: at(v1, 34, 39), totalMinor: null })).ok && !(await A.undoCalendarChangeAction({ id: (mine.a as { undo: { id: string } }).undo.id })).ok);
loginAs(M);
check("a booking cannot be moved into another company's villa", !(await A.moveBookingAction({ bookingId: bk, to: at(foreign, 70, 72), expected: at(v1, 34, 39), totalMinor: null })).ok);
loginAs(H);
const denied = await A.previewNightsAction({ selection: sel([v1], 70, 71), change: { closed: true } });
check("a housekeeper is told no, politely", !denied.ok && /role/.test(denied.error));

// --- review findings
loginAs(M);
{
  const v = await villa(p1, "S9");
  const [feed] = await sql`insert into channel_calendar_feeds (organization_id, villa_id, booking_channel_id, feed_name, feed_url) values (${M.orgId}, ${v}, ${airbnb}, 'Feed', 'https://x.test/a.ics') returning id`;
  const ical = await booking(v, 200, 205, { channel: airbnb });
  await sql`insert into channel_calendar_events (organization_id, feed_id, external_uid, check_in, check_out, booking_id) values (${M.orgId}, ${feed.id}, ${"u" + tag}, ${day(200)}, ${day(205)}, ${ical})`;
  const r = await A.moveBookingAction({ bookingId: ical, to: { villaId: v, checkIn: day(210), checkOut: day(215) }, expected: { villaId: v, checkIn: day(200), checkOut: day(205) }, totalMinor: null });
  check("a booking from a calendar link does not move either", !r.ok && /Airbnb/.test(r.error));

  const long = await booking(v, 220, 225);
  await sql`insert into villa_calendar_blocks (organization_id, villa_id, block_type, status, starts_at, ends_at, title, source_type) values (${M.orgId}, ${v}, 'maintenance_block', 'active', ${day(220) + "T00:00:00+08:00"}, ${day(221) + "T00:00:00+08:00"}, 'Leak', 'manual')`;
  const [arrival] = await sql`insert into operation_tasks (organization_id, task_code, title, category, source, villa_id, booking_id, scheduled_for, due_at, status) values (${M.orgId}, ${"A" + tag}, 'Flowers', 'guest_request', 'booking', ${v}, ${long}, ${day(225)}, ${day(220) + "T12:00:00Z"}, 'open') returning id`;
  const e = await A.moveBookingAction({ bookingId: long, to: { villaId: v, checkIn: day(220), checkOut: day(227) }, expected: { villaId: v, checkIn: day(220), checkOut: day(225) }, totalMinor: null });
  check("a longer stay looks only at the added nights", e.ok, JSON.stringify(e));
  check("an arrival task keeps its time when only the check-out moves", (await sql`select due_at from operation_tasks where id = ${arrival.id}`)[0].due_at.toISOString().slice(0, 10) === day(220));
  await booking(v, 228, 230);
  check("but not into another booking", !(await A.moveBookingAction({ bookingId: long, to: { villaId: v, checkIn: day(220), checkOut: day(229) }, expected: { villaId: v, checkIn: day(220), checkOut: day(227) }, totalMinor: null })).ok);
}

// --- 9. speed
if (process.env.PERF) {
  const pp = await project(O.orgId, "Big");
  await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) select ${pp}, (select id from asset_types limit 1), 'B' || g, 'b' || g || ${tag}, 'Big villa ' || g, 1 + g % 4, 'ready' from generate_series(1, 100) g`;
  await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) select ${O.orgId}, 'P' || v.unit_code || ${tag}, 'r', 'villa', v.id, 20000, 'USD', 'active' from villas v where project_id = ${pp}`;
  await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount, channel_id) select ${O.orgId}, v.id, 'P' || v.unit_code || '-' || k || '-' || ${tag}, 'confirmed', ${day(0)}::date + k * 6, ${day(0)}::date + k * 6 + 4, 4, 'USD', 800, ${direct} from villas v, generate_series(0, 60) k where v.project_id = ${pp}`;
  await sql`insert into villa_rate_overrides (organization_id, villa_id, stay_date, nightly_rate_minor) select ${O.orgId}, v.id, ${day(0)}::date + k, 33000 from villas v, generate_series(0, 300, 3) k where v.project_id = ${pp}`;
  await sql`analyze`;
  const times: number[] = [];
  let size = 0;
  for (let i = 0; i < 8; i++) {
    const t = performance.now();
    const r = await loadCalendarBoard({ organizationId: O.orgId, from: day(0), to: day(90) });
    size = JSON.stringify(r).length;
    times.push(Math.round(performance.now() - t));
  }
  console.log("board 101 villas x 90 days, ms:", times.join(" "), "json KB:", Math.round(size / 1024));
  check("100 villas x 90 days are read in under a second", Math.max(...times.slice(1)) < 1000);
}
await done();
