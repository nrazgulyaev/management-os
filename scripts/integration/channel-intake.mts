// Channel bookings and calendar pushes on a THROWAWAY local Postgres, through the
// real channel service: what is sent to a channel, and what a channel booking does.
// No network: the transport is a recorder. Run like the other integration scripts.
import { sql, check, done, makeOrg, loginAs, fd, act, tag } from "./_harness/world.mts";

// The app does not patch BigInt; neither may this test, or it would hide a crash.
delete (BigInt.prototype as { toJSON?: unknown }).toJSON;
globalThis.fetch = (async () => { throw new Error("network is not allowed in this test"); }) as typeof fetch;

const A = await makeOrg("CHA", "management");
const B = await makeOrg("CHB", "management");
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const mkVilla = async (orgId: string, code: string) => {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${orgId}, ${code + "p" + tag}, ${code}, 'Bali') returning id`;
  const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), ${code}, ${code.toLowerCase() + tag}, ${code}, 2, 'ready') returning id`;
  return { id: v.id as string, projectId: p.id as string };
};
const vA = await mkVilla(A.orgId, "CA1");
const vB = await mkVilla(B.orgId, "CB1");
const mkConn = async (orgId: string, villaId: string, channel = "booking_com") =>
  (await sql`insert into channel_connections (organization_id, villa_id, channel, external_property_id, status) values (${orgId}, ${villaId}, ${channel}, ${"ext" + villaId.slice(0, 6)}, 'active') returning id`)[0].id as string;
const cA = await mkConn(A.orgId, vA.id);
const cB = await mkConn(B.orgId, vB.id);

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

// --- recorder transport ---
type Push = { availabilityPerDay?: Map<string, number>; ratesPerDay?: Map<string, { amountMinor: bigint; currency: string }>; startDate: Date };
const sent: { availability: Push[]; rates: Push[] } = { availability: [], rates: [] };
const ok = (n: number) => ({ success: true, recordsProcessed: n, recordsSucceeded: n, recordsFailed: 0, errors: [], durationMs: 1, apiCallsCount: 1 });
const { DryRunChannelProvider } = await import("../../src/lib/channel-manager/providers/dry-run");
const recorder = new DryRunChannelProvider("booking_com");
DryRunChannelProvider.prototype.pushAvailability = async (i) => { sent.availability.push(i as Push); return ok(i.availabilityPerDay.size); };
DryRunChannelProvider.prototype.pushRates = async (i) => { sent.rates.push(i as Push); return ok(i.ratesPerDay.size); };

const svc = await import("../../src/lib/channel-manager/service");
const reservation = (id: string, from: string, to: string, o: Record<string, unknown> = {}) => ({
  externalReservationId: id + tag, externalStatus: "Book",
  guest: { firstName: "Mia", lastName: "Stone", email: `mia-${tag}@example.test` },
  checkIn: new Date(from + "T00:00:00Z"), checkOut: new Date(to + "T00:00:00Z"),
  adults: 2, totalAmountMinor: 90000n, currency: "USD", commissionMinor: 13500n,
  paymentCollectedBy: "channel" as const, reservationCreatedAt: new Date(), rawPayload: {}, ...o,
});
const intake = async (conn: string, r: ReturnType<typeof reservation>) => {
  try { return await svc.handleIncomingReservation(conn, r as never); }
  catch (e) { return { outcome: "threw" as string, error: e instanceof Error ? e.message : String(e), internalBookingId: undefined }; }
};
const bookingRow = async (id?: string) => id ? (await sql`select * from bookings where id = ${id}`)[0] : undefined;
const insBooking = async (orgId: string, villaId: string, from: string, to: string, status: string) =>
  (await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, gross_amount, notes) values (${orgId}, ${villaId}, ${"M" + Math.random().toString(36).slice(2, 9)}, ${status}, ${from}, ${to}, 2, 100, 'kept note') returning id`)[0].id as string;

// ---- D1/D9 availability push ----
await insBooking(A.orgId, vA.id, day(3), day(5), "checked_in");
await sql`insert into villa_calendar_blocks (organization_id, villa_id, block_type, source_type, starts_at, ends_at, title) values (${A.orgId}, ${vA.id}, 'maintenance_block', 'manual', ${day(8) + "T00:00:00Z"}, ${day(10) + "T00:00:00Z"}, 'Pool')`;
await svc.syncInventoryForConnection(cA, { provider: recorder } as never);
const av = sent.availability.at(-1)?.availabilityPerDay ?? new Map<string, number>();
check("D1 nights of a stay are sent as occupied", av.get(day(3)) === 0 && av.get(day(4)) === 0, `${av.get(day(3))},${av.get(day(4))}`);
check("D1 check-out day and free nights are sent as free", av.get(day(5)) === 1 && av.get(day(20)) === 1);
check("D1 blocked nights are sent as occupied", av.get(day(8)) === 0 && av.get(day(9)) === 0 && av.get(day(10)) === 1);
const RealDate = Date;
{ // 23:30 UTC on 1 June is already 2 June in Bali.
  const fixed = Date.parse("2027-06-01T23:30:00Z");
  class Frozen extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(fixed); } static now() { return fixed; } }
  globalThis.Date = Frozen as DateConstructor;
  await svc.syncInventoryForConnection(cA, { provider: recorder } as never);
  globalThis.Date = RealDate;
}
const first = [...(sent.availability.at(-1)?.availabilityPerDay.keys() ?? [])][0];
check("D9 the first day sent is today in Bali", first === "2027-06-02", String(first));

// ---- D2 rates ----
const noPrices = await svc.syncRatesForConnection(cA, { provider: recorder } as never);
check("D2 a villa without prices is not reported as sent", noPrices.ok === false && !!noPrices.error, JSON.stringify(noPrices));
await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${A.orgId}, ${"RS" + tag}, ${"R" + tag}, 'villa', ${vA.id}, 25000, 'USD', 'active')`;
const priced = await svc.syncRatesForConnection(cA, { provider: recorder } as never);
const rates = sent.rates.at(-1)?.ratesPerDay;
check("D2 prices from the pricing engine are sent", priced.ok && rates?.get(day(20))?.amountMinor === 25000n && (rates?.size ?? 0) > 300, `${rates?.size} ${JSON.stringify(priced)}`);
check("D2 a zero price is never sent", ![...(rates?.values() ?? [])].some((r) => r.amountMinor <= 0n));

const notConnected = await svc.syncInventoryForConnection(cA);
check("D8 a connection without credentials is not reported as synced", notConnected.ok === false, JSON.stringify(notConnected));

// ---- intake basics + D4 ----
const n1 = await intake(cA, reservation("n1", day(30), day(33)));
const b1 = await bookingRow(n1.internalBookingId);
check("intake creates a booking in the connection's company", n1.outcome === "created" && b1?.organization_id === A.orgId && b1?.nights === 3 && Number(b1?.gross_amount) === 900, JSON.stringify({ o: n1.outcome, e: n1.error }));
const blockOf = async (id?: string) => id ? (await sql`select status, starts_at from villa_calendar_blocks where source_type='booking' and source_id=${id}`) : [];
const tasksOf = async (id?: string) => id ? (await sql`select t.category, r.run_status from booking_automation_runs r left join operation_tasks t on t.id = r.task_id where r.booking_id = ${id}`) : [];
loginAs(A);
const { createBookingAction } = await import("../../src/features/bookings/actions");
await act(() => createBookingAction(null, fd({ villaId: vA.id, bookingCode: "MAN" + tag, status: "confirmed", checkIn: day(40), checkOut: day(43), adults: 2, currency: "USD", grossAmount: 100 })));
const [man] = await sql`select id from bookings where booking_code = ${"MAN" + tag}`;
const cats = (r: { category?: string }[]) => r.map((x) => x.category).sort().join(",");
const [tm, t1] = [await tasksOf(man?.id), await tasksOf(n1.internalBookingId)];
check("D4 a channel booking creates the same tasks as a manual one", tm.length >= 2 && cats(tm as never) === cats(t1 as never), `manual=${cats(tm as never)} channel=${cats(t1 as never)}`);
check("D4 a channel booking gets its calendar block", (await blockOf(n1.internalBookingId))[0]?.status === "active");

const again = await intake(cA, reservation("n1", day(30), day(33)));
const [dup] = await sql`select count(*)::int c from bookings where source_reference = ${"n1" + tag}`;
check("the same booking delivered twice changes nothing", again.outcome === "no_change" && dup.c === 1, `${again.outcome} ${dup.c}`);

const moved = await intake(cA, reservation("n1", day(31), day(35), { totalAmountMinor: 120000n }));
const b1m = await bookingRow(n1.internalBookingId);
const bl = (await blockOf(n1.internalBookingId))[0];
check("a date change moves the booking, its nights and its block", moved.outcome === "updated" && b1m?.nights === 4 && Number(b1m?.gross_amount) === 1200 && new Date(bl?.starts_at ?? 0).toISOString().slice(0, 10) === day(31), `${moved.outcome} nights=${b1m?.nights}`);

// ---- D3 ----
for (const [name, from, to, make] of [
  ["a guest already in the villa", 3, 5, async () => {}],
  ["a tentative booking", 50, 53, () => insBooking(A.orgId, vA.id, day(50), day(53), "tentative")],
  ["a hold", 60, 63, () => sql`insert into direct_booking_holds (organization_id, hold_code, hold_token_hash, token_prefix, villa_id, check_in, check_out, nights, currency, total_minor, average_nightly_minor, quote_snapshot_json, status, expires_at) values (${A.orgId}, ${"H" + tag}, ${"h" + tag}, 'x', ${vA.id}, ${day(60)}, ${day(63)}, 3, 'USD', 1, 1, '{}', 'active', now() + interval '1 hour')`],
  ["a maintenance block", 8, 10, async () => {}],
  ["an owner stay", 70, 73, async () => { const [o] = await sql`insert into owners (organization_id, display_name, email) values (${A.orgId}, 'O', ${"o" + tag + "@example.test"}) returning id`; await sql`insert into owner_stay_requests (organization_id, owner_id, villa_id, requested_start, requested_end, status) values (${A.orgId}, ${o.id}, ${vA.id}, ${day(70)}, ${day(73)}, 'approved')`; }],
] as Array<[string, number, number, () => Promise<unknown>]>) {
  await make();
  const r = await intake(cA, reservation("c" + from, day(from), day(to)));
  check(`D3 a channel booking over ${name} is held as a conflict`, r.outcome === "conflict_pending", `${r.outcome} ${r.error ?? ""}`);
}
await sql`insert into direct_booking_holds (organization_id, hold_code, hold_token_hash, token_prefix, villa_id, check_in, check_out, nights, currency, total_minor, average_nightly_minor, quote_snapshot_json, status, expires_at) values (${A.orgId}, ${"HX" + tag}, ${"hx" + tag}, 'x', ${vA.id}, ${day(80)}, ${day(83)}, 3, 'USD', 1, 1, '{}', 'active', now() - interval '1 minute')`;
check("an expired hold no longer blocks", (await intake(cA, reservation("ex", day(80), day(83)))).outcome === "created");

// ---- D5 ----
const g = await intake(cB, reservation("g1", day(30), day(33)));
const bg = await bookingRow(g.internalBookingId);
const [guest] = bg?.guest_id ? await sql`select organization_id from guests where id = ${bg.guest_id}` : [undefined];
check("D5 the guest record is never taken from another company", guest?.organization_id === B.orgId, `${g.outcome}`);

// ---- D7 ----
await sql`update bookings set notes = 'Allergic to nuts' where id = ${n1.internalBookingId ?? null}`;
const can = await intake(cA, reservation("n1", day(31), day(35), { externalStatus: "Cancelled", totalAmountMinor: 120000n }));
const b1c = await bookingRow(n1.internalBookingId);
check("D7 a cancellation keeps the notes", can.outcome === "cancelled" && b1c?.status === "cancelled" && /Allergic to nuts[\s\S]*Cancelled/.test(b1c?.notes ?? ""), JSON.stringify(b1c?.notes ?? null));
check("a cancellation frees the calendar block", (await blockOf(n1.internalBookingId))[0]?.status === "cancelled");
await intake(cA, reservation("n1", day(31), day(35), { externalStatus: "Cancelled", totalAmountMinor: 120000n }));
check("a repeated cancellation adds nothing", (await bookingRow(n1.internalBookingId))?.notes === b1c?.notes);

// ---- conflict resolution by a person ----
const oldId = await insBooking(A.orgId, vA.id, day(90), day(93), "confirmed");
const cf = await intake(cA, reservation("cf", day(91), day(94)));
const [cfRow] = await sql`select id from channel_reservations where external_reservation_id = ${"cf" + tag}`;
loginAs(B);
const foreign = await act(() => svc.resolveConflictByConfirmingNew(cfRow?.id));
check("another company cannot resolve the conflict", foreign.result?.ok === false && (await bookingRow(oldId))?.status === "confirmed");
loginAs(A);
const res = await act(() => svc.resolveConflictByConfirmingNew(cfRow?.id));
const [occ] = await sql`select count(*)::int c from bookings where villa_id = ${vA.id} and status not in ('cancelled','no_show') and check_in < ${day(94)} and check_out > ${day(90)}`;
check("accepting the new booking cancels the old one and leaves exactly one", cf.outcome === "conflict_pending" && res.result?.ok === true && occ.c === 1 && (await bookingRow(oldId))?.status === "cancelled", `${JSON.stringify(res.result ?? res.error)} live=${occ.c}`);
check("the cancelled booking keeps its notes", /kept note/.test((await bookingRow(oldId))?.notes ?? ""));

// ---- D6 races ----
const N = 50;
const race = await Promise.all(Array.from({ length: N }, (_, i) => intake(cA, reservation("r" + i + "-", day(120), day(124)))));
const [rc] = await sql`select count(*)::int c from bookings where villa_id = ${vA.id} and status <> 'cancelled' and check_in < ${day(124)} and check_out > ${day(120)}`;
check(`D6 ${N} channel bookings at once for the same nights give exactly one booking`, rc.c === 1 && race.filter((r) => r.outcome === "created").length === 1, `rows=${rc.c} outcomes=${[...new Set(race.map((r) => r.outcome))]}`);
const manual = await Promise.all(Array.from({ length: N }, (_, i) => i % 2
  ? act(() => createBookingAction(null, fd({ villaId: vA.id, bookingCode: `RM${i}${tag}`, status: "confirmed", checkIn: day(130), checkOut: day(133), adults: 2, currency: "USD", grossAmount: 100 })))
  : intake(cA, reservation("x" + i + "-", day(131), day(134)))));
const [mc] = await sql`select count(*)::int c from bookings where villa_id = ${vA.id} and status <> 'cancelled' and check_in < ${day(134)} and check_out > ${day(130)}`;
check(`D6 ${N} mixed manual and channel bookings give exactly one booking`, mc.c === 1, `rows=${mc.c} n=${manual.length}`);
const same = await Promise.all(Array.from({ length: 10 }, () => intake(cA, reservation("same", day(140), day(142)))));
const [sc] = await sql`select count(*)::int c from bookings where source_reference = ${"same" + tag}`;
check("ten deliveries of one booking at once give one booking and no errors", sc.c === 1 && same.every((r) => r.outcome !== "threw" && r.outcome !== "failed"), `${sc.c} ${[...new Set(same.map((r) => r.outcome))]}`);

// ---- D8 buttons of the channel manager page ----
const mgr = await import("../../src/features/channels/manager-actions");
loginAs(A);
const sendRes = await act(() => mgr.sendVillaToChannelAction(null, fd({ villaId: vA.id, channelKey: "booking_com" })));
check("D8 Send now without credentials says not connected", JSON.stringify(sendRes).includes("Not connected"), JSON.stringify(sendRes));
const noConn = await act(() => mgr.sendVillaToChannelAction(null, fd({ villaId: vA.id, channelKey: "agoda" })));
check("D8 Send now to a channel never connected says not connected", JSON.stringify(noConn).includes("Not connected"), JSON.stringify(noConn));
await sql`update channel_connections set status = 'error' where id = ${cA}`;
for (const syncType of ["inventory_push", "rates_push", "reservations_pull"]) {
  const r = await act(() => mgr.retryConnectionSyncAction(null, fd({ connectionId: cA, syncType })));
  check(`D8 retry ${syncType} does not claim success`, JSON.stringify(r).includes('"ok":false'), JSON.stringify(r));
}
const [st] = await sql`select status from channel_connections where id = ${cA}`;
check("D8 a failed retry leaves the connection in error", st.status === "error", st.status);
const [fake] = await sql`select count(*)::int c from channel_push_events where organization_id = ${A.orgId}`;
check("D8 nothing is recorded as sent", fake.c === 0, String(fake.c));
loginAs(B);
const foreignRetry = await act(() => mgr.retryConnectionSyncAction(null, fd({ connectionId: cA, syncType: "inventory_push" })));
check("another company cannot use the connection", JSON.stringify(foreignRetry).includes("not found"), JSON.stringify(foreignRetry));
loginAs(A);
const { getAriPushGrid } = await import("../../src/features/channels/manager");
const gridNow = await getAriPushGrid({ days: 14 });
const cell = (n: number) => gridNow.villas.find((v) => v.villaId === vA.id)?.cells.find((c) => c.date === day(n));
check("the grid starts today in Bali and shows blocks as closed", gridNow.dates[0] === day(0) && cell(8)?.available === false && cell(8)?.reason === "maintenance_block", JSON.stringify(cell(8)));

// ---- D10 ----
const [ch] = await sql`select count(*)::int c from booking_channels where lower(name) = 'booking.com' and key in ('booking', 'booking_com')`;
check("D10 one shared Booking.com catalogue row, no duplicate", ch.c === 1, String(ch.c));
await done();
