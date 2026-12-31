// Identical villas sold as one type, end to end on a THROWAWAY local Postgres with an
// imitation of the delivery service: the count of free villas, the villa each guest
// gets, moving bookings to fit one more, and what stays for a person to decide.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";
import { FakeChannex } from "./_harness/fake-channex.mts";

delete (BigInt.prototype as { toJSON?: unknown }).toJSON;
const fx = new FakeChannex();
fx.install();
fx.hotelRooms = 2;

const setup = await import("../../src/lib/channel-manager/delivery/setup");
const worker = await import("../../src/lib/channel-manager/delivery/worker");
const intake = await import("../../src/lib/channel-manager/delivery/intake");
const service = await import("../../src/lib/channel-manager/service");
const queries = await import("../../src/features/channels/delivery-queries");
const manage = await import("../../src/features/sales-types/manage");
const overview = await import("../../src/features/sales-types/overview");
const { moveBooking, letSystemChooseVilla } = await import("../../src/features/bookings/move");
const { createBookingByTypeAction } = await import("../../src/features/bookings/by-type-actions");
const stays = await import("../../src/features/guest-stays/services");
const { generateStayToken, hashStayToken } = await import("../../src/features/guest-stays/token");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const A = await makeOrg("STA", "management");
const B = await makeOrg("STB", "management");
const who = { organizationId: A.orgId, userId: A.userId };
loginAs(A);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"et" + tag}, 'Eternal', 'Bali') returning id`;
const mkVilla = async (code: string, bedrooms: number, price: number) => {
  const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), ${code}, ${code.toLowerCase() + tag}, ${"Villa " + code}, ${bedrooms}, 'ready') returning id`;
  await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${A.orgId}, ${"RS" + code + tag}, ${"R" + code + tag}, 'villa', ${v.id}, ${price}, 'USD', 'active')`;
  const [o] = await sql`insert into owners (organization_id, display_name, commission_pct) values (${A.orgId}, 'Owner', 0.2) returning id`;
  await sql`insert into ownership_shares (organization_id, owner_id, villa_id, share_percent, starts_on) values (${A.orgId}, ${o.id}, ${v.id}, 100, ${day(-1)})`;
  await sql`insert into villa_listing_profiles (organization_id, villa_id, title, description, max_guests) values (${A.orgId}, ${v.id}, 'Villa', 'A pool.', 4)`;
  await sql`insert into villa_photos (organization_id, villa_id, url) values (${A.orgId}, ${v.id}, 'https://x.test/p.jpg')`;
  return v.id as string;
};
const [S1, S2, S3] = [await mkVilla("S1", 2, 20000), await mkVilla("S2", 2, 20000), await mkVilla("S3", 2, 20000)];
const [P1, P2] = [await mkVilla("P1", 3, 30000), await mkVilla("P2", 3, 30000)];
const code = (id?: string | null) => ({ [S1]: "S1", [S2]: "S2", [S3]: "S3", [P1]: "P1", [P2]: "P2" })[id ?? ""] ?? String(id);
const [pool] = await sql`insert into villa_pools (organization_id, project_id, name, cleanings_per_week) values (${A.orgId}, ${p.id}, '2-bedroom villas', 2) returning id`;
for (const v of [S1, S2, S3]) await sql`insert into villa_pool_members (organization_id, pool_id, villa_id, from_date) values (${A.orgId}, ${pool.id}, ${v}, ${day(0)})`;

const bookings = () => sql`select id, villa_id, source_reference as code, status, check_in::text as f, check_out::text as t, sales_type_id, villa_pinned_at, gross_amount from bookings where organization_id = ${A.orgId} order by created_at`;
const of = async (ref: string) => (await bookings()).find((b) => b.code === ref + tag);
/** No two live stays may share a night in one villa. */
const overlaps = async () =>
  (await sql`select count(*)::int as n from bookings a join bookings b on a.villa_id = b.villa_id and a.id < b.id and a.check_in < b.check_out and b.check_in < a.check_out
              where a.organization_id = ${A.orgId} and a.status in ('confirmed','checked_in','tentative') and b.status in ('confirmed','checked_in','tentative')`)[0].n as number;
/** A person puts a booking into a villa. */
const place = (b: Record<string, any>, villaId: string, from = b.f as string, to = b.t as string) =>
  moveBooking({ organizationId: A.orgId, actorUserId: A.userId, bookingId: b.id, to: { villaId, checkIn: from, checkOut: to }, expected: { villaId: b.villa_id, checkIn: b.f, checkOut: b.t }, totalMinor: null });
const direct = async (villa: string, from: number, to: number) =>
  (await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, gross_amount, currency) values (${A.orgId}, ${villa}, ${"D" + Math.random().toString(36).slice(2, 10)}, 'confirmed', ${day(from)}, ${day(to)}, ${to - from}, 100, 'USD') returning id`)[0].id as string;

// ---- 1. the type ----
const base = { name: "2-bedroom villa", poolId: pool.id as string, villaIds: [], leadVillaId: S1, settleDays: 3 };
check("1 the main villa has to be one of them", (await manage.createSalesType(who, { ...base, leadVillaId: P1 })).ok === false);
check("1 another company cannot use this pool", (await manage.createSalesType({ organizationId: B.orgId, userId: null }, base)).ok === false);
const made = await manage.createSalesType(who, base);
const [T] = await sql`select * from villa_sales_types where organization_id = ${A.orgId}`;
check("1 a type is made from a rental pool", made.ok && T?.villa_pool_id === pool.id, JSON.stringify(made));
check("1 a villa is in one type only", (await manage.createSalesType(who, { ...base, poolId: null, villaIds: [S1, S2], name: "Again" })).ok === false);
const second = await manage.createSalesType(who, { ...base, name: "3-bedroom villa", poolId: null, villaIds: [P1, P2], leadVillaId: P1 });
const [T3] = await sql`select * from villa_sales_types where organization_id = ${A.orgId} and villa_pool_id is null`;
check("1 a type can be put together by hand", second.ok && !!T3, JSON.stringify(second));

// ---- 2. connection ----
await setup.saveAccount(who, { apiKey: fx.key, environment: "staging", publicUrl: "https://app.example.test" });
const [acc] = await sql`select * from channel_transport_accounts where organization_id = ${A.orgId}`;
const connect = async (typeId: string, roomId: string, rateId: string) => {
  const l = await setup.linkVilla(who, typeId);
  if (!l.ok) return l;
  const c = await setup.startConnection(who, { villaId: typeId, channel: "booking_com", platformPropertyId: "6519420", publicUrl: "" });
  if (!c.ok) return c;
  return setup.chooseListing(who, { connectionId: c.connectionId, listingId: roomId, rateId, platformPropertyId: "6519420" });
};
const fixed = await direct(S1, 10, 13); // booked for this very villa, before the type
const c1 = await connect(T.id, "1001", "501");
const c2 = await connect(T3.id, "1002", "502");
const linkOf = async (id: string) => (await sql`select * from channel_villa_links where sales_type_id = ${id}`)[0];
const [l2, l3] = [await linkOf(T.id), await linkOf(T3.id)];
check("2 both types are kinds of room in one property", c1.ok && c2.ok && fx.properties.size === 1 && l2.external_property_id === l3.external_property_id && l2.external_room_type_id !== l3.external_room_type_id, JSON.stringify([c1, c2]));
check("2 the service is told how many villas there are", fx.roomTypes.get(l2.external_room_type_id)?.count_of_rooms === 3 && fx.roomTypes.get(l3.external_room_type_id)?.count_of_rooms === 2);
const preview = await queries.getGoLivePreview(T.id);
check("2 before going live a person sees the count", preview?.problems.length === 0 && preview.nights[0].units === 3 && preview.nights[10].units === 2 && preview.nights[0].after.booking_com.priceMinor === "20000", JSON.stringify(preview?.problems));
const live = await setup.goLive(who, T.id);
const live3 = await setup.goLive(who, T3.id);
check("2 both go live", live.ok && live3.ok, JSON.stringify([live, live3]));
check("2 the hotel is linked once, with both kinds of room", fx.channels.size === 1 && [...fx.channels.values()][0].mappings.length === 2, JSON.stringify([...fx.channels.values()].map((c) => c.mappings)));
const run = () => worker.runDelivery({ budgetMs: 20_000, once: true });
const free = (l: typeof l2, n: number) => fx.availability.get(l.external_room_type_id)!.get(day(n));
await run();
check("2 the platform gets the number of free villas, not one villa", free(l2, 0) === 3 && free(l2, 10) === 2 && free(l3, 10) === 2, `${free(l2, 0)} ${free(l2, 10)} ${free(l3, 10)}`);
const status = await queries.getDeliveryStatus();
check("2 the status page lists the type as one line", status.villas.filter((v) => v.typeVillaIds).length === 2 && status.villas.find((v) => v.villaId === T.id)?.state === "live");

// ---- 3. bookings from the platform ----
const at = (() => { let n = 0; return () => new Date(Date.now() + ++n * 1000).toISOString().replace("Z", ""); })();
const room = (l: typeof l2, from: number, to: number, amount = "600.00") => ({ room_type_id: l.external_room_type_id, rate_plan_id: "p", checkin_date: day(from), checkout_date: day(to), amount, days: {}, occupancy: { adults: 2, children: 0 } });
const guest = async (ref: string, from: number, to: number, over: { status?: "new" | "modified" | "cancelled"; rooms?: object[]; amount?: string; l?: typeof l2 } = {}) => {
  fx.revision({ property: l2.external_property_id, code: ref + tag, from: day(from), to: day(to), status: over.status, amount: over.amount, at: at(), extra: { rooms: over.rooms ?? [room(over.l ?? l2, from, to)] } });
  await intake.pullChanges(acc.id);
  return of(ref);
};
const g1 = await guest("G1", 13, 16);
check("3 a guest gets the villa where the stay sits next to another one", code(g1?.villa_id) === "S1" && g1?.sales_type_id === T.id && g1?.villa_pinned_at === null, code(g1?.villa_id));
const g2 = await guest("G2", 13, 16);
const g3 = await guest("G3", 13, 16);
check("3 the next guests get other villas", new Set([g1, g2, g3].map((g) => g?.villa_id)).size === 3, [g1, g2, g3].map((g) => code(g?.villa_id)).join());
await run();
check("3 the platform hears that the type is full", free(l2, 13) === 0 && free(l2, 16) === 3 && free(l3, 13) === 2, `${free(l2, 13)} ${free(l2, 16)}`);
const p3 = await guest("H1", 13, 16, { l: l3 });
check("3 a booking of the other type goes to the other type", ["P1", "P2"].includes(code(p3?.villa_id)));
await guest("G2", 13, 16, { status: "cancelled" });
await run();
check("3 a cancellation gives a villa back", (await of("G2"))?.status === "cancelled" && free(l2, 13) === 1);
const g1b = await guest("G1", 13, 17, { status: "modified" });
check("3 longer dates keep the villa when it is free", g1b?.villa_id === g1?.villa_id && g1b?.t === day(17));

// ---- 4. every night has a free villa, but no villa has every night ----
await guest("K1", 40, 43);
await guest("K2", 44, 47);
await guest("K3", 40, 47);
// S?: K3 40-47 in one villa; K1 and K2 share another; make them stand apart by hand.
const kv = async () => Object.fromEntries((await bookings()).filter((b) => /^K/.test(b.code ?? "")).map((b) => [b.code!.slice(0, 2), b.villa_id as string]));
const before = await kv();
const third = [S1, S2, S3].find((v) => !Object.values(before).includes(v))!;
await place((await of("K2"))!, third);
await letSystemChooseVilla({ organizationId: A.orgId, actorUserId: A.userId, bookingId: (await of("K2"))!.id });
await run();
const spread = await kv();
check("4 the count still offers the whole week, because one booking may move", new Set(Object.values(spread)).size === 3 && [40, 41, 42, 43, 44, 45, 46].every((n) => (free(l2, n) ?? 0) >= 1), [40, 41, 42, 43, 44, 45, 46].map((n) => free(l2, n)).join());
const k5 = await guest("K5", 40, 47);
const after = await kv();
check("4 a booking moves aside and the week-long guest fits", k5?.status === "confirmed" && after.K1 === after.K2 && after.K3 !== after.K5 && (await overlaps()) === 0, JSON.stringify(Object.fromEntries(Object.entries(after).map(([k, v]) => [k, code(v)]))));
const [moved] = await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and action = 'booking.villa_reassigned'`;
check("4 the move is written down", moved.n >= 1);
const [blocks] = await sql`select count(*)::int as n from villa_calendar_blocks b join bookings k on k.id = b.source_id where b.source_type = 'booking' and b.status = 'active' and k.organization_id = ${A.orgId} and b.villa_id <> k.villa_id`;
check("4 the calendar follows the moved booking", blocks.n === 0, String(blocks.n));

// ---- 5. what never moves ----
await guest("L1", 60, 63);
await guest("L2", 64, 67);
const lv = [(await of("L1"))!, (await of("L2"))!];
if (lv[1].villa_id !== S2) await place(lv[1], S2);
if (lv[0].villa_id === S3) await place(lv[0], S1);
const toS3 = await place((await of("L1"))!, S3);
const l1 = await of("L1");
check("5 a person can put a platform booking into another villa of the type", toS3.ok && l1?.villa_id === S3 && l1?.villa_pinned_at !== null && Number(l1?.gross_amount) === 600, JSON.stringify(toS3));
const outside = await place(l1!, P1);
const dates = await place(l1!, S2, day(70), day(73));
check("5 but not into another type, and not to other dates", !outside.ok && !dates.ok, JSON.stringify([outside, dates]));
await sql`update bookings set villa_pinned_at = now() where id = ${lv[1].id}`;
await direct(S1, 60, 67);
await run();
check("5 nights that nobody can take as a whole are not offered as if they could", [60, 61, 62, 63, 64, 65, 66].some((n) => free(l2, n) === 0), [60, 61, 62, 63, 64, 65, 66].map((n) => free(l2, n)).join());
const l5 = await guest("L5", 60, 67);
const [pend] = await sql`select r.id from channel_reservations r where r.organization_id = ${A.orgId} and r.external_reservation_id = ${"L5" + tag} and r.conflict_pending`;
check("5 a guest who fits nowhere waits for a person, and nobody is moved", !l5 && !!pend && (await of("L1"))?.villa_id === S3 && (await of("L2"))?.villa_id === S2);
const list = await queries.listChannelConflicts();
check("5 the team sees it as a question about the type", list.length === 1 && list[0].isType && list[0].villaName === "2-bedroom villa", JSON.stringify(list));
const cancelled = async () => (await bookings()).filter((b) => b.status === "cancelled").length;
const gone = await cancelled();
const unpinned = await letSystemChooseVilla({ organizationId: A.orgId, actorUserId: A.userId, bookingId: lv[0].id });
await letSystemChooseVilla({ organizationId: A.orgId, actorUserId: A.userId, bookingId: lv[1].id });
await service.resolveConflictByConfirmingNew(pend.id);
check("5 once the villas may change again it fits, and nobody is cancelled", unpinned.ok && (await cancelled()) === gone && !!(await of("L5"))?.villa_id && (await overlaps()) === 0, code((await of("L5"))?.villa_id));

// ---- 6. two villas in one booking ----
await guest("M1", 80, 83, { rooms: [room(l2, 80, 83, "300.00"), room(l2, 80, 83, "300.00"), room(l3, 80, 83, "900.00")], amount: "1500.00" });
const parts = (await bookings()).filter((b) => b.code?.startsWith("M1" + tag));
check("6 three villas in one booking become three bookings with their own price", parts.length === 3 && new Set(parts.map((b) => b.villa_id)).size === 3 && parts.map((b) => Number(b.gross_amount)).sort((a, b) => a - b).join() === "300,300,900", JSON.stringify(parts.map((b) => [code(b.villa_id), b.gross_amount])));
await guest("M1", 80, 83, { status: "modified", rooms: [room(l2, 80, 83, "300.00"), room(l3, 80, 83, "900.00")], amount: "1200.00" });
const left = (await bookings()).filter((b) => b.code?.startsWith("M1" + tag) && b.status === "confirmed");
check("6 one villa less cancels one booking only", left.length === 2, String(left.length));
await guest("M1", 80, 83, { status: "cancelled", rooms: [] });
check("6 a cancellation ends all of them", (await bookings()).filter((b) => b.code?.startsWith("M1" + tag) && b.status !== "cancelled").length === 0);

// ---- 7. many at once ----
await Promise.all(["Q1", "Q2", "Q3", "Q4"].map(async (ref) => {
  const [conn] = await sql`select id from channel_connections where sales_type_id = ${T.id}`;
  return service.handleIncomingReservation(conn.id, { externalReservationId: ref + tag, externalStatus: "new", guest: { firstName: "Q", lastName: ref }, checkIn: new Date(day(100) + "T00:00:00Z"), checkOut: new Date(day(103) + "T00:00:00Z"), adults: 2, totalAmountMinor: 90000n, currency: "USD", paymentCollectedBy: "channel", reservationCreatedAt: new Date(), rawPayload: {} } as never);
}));
const q = (await bookings()).filter((b) => b.code?.startsWith("Q"));
check("7 four guests at the same moment for three villas: three in, one asks a person", q.length === 3 && (await overlaps()) === 0, String(q.length));

// ---- 8. a booking by type from the desk ----
const desk = await createBookingByTypeAction(null, (() => { const f = new FormData(); for (const [k, v] of Object.entries({ assetTypeId: T.id, checkIn: day(120), checkOut: day(123), guestName: "Desk Guest", adults: "2", grossAmount: "300" })) f.set(k, v); return f; })()).catch((e: { digest?: string; message: string }) => ({ ok: !!e.digest, error: e.message }));
const [deskRow] = await sql`select * from bookings where organization_id = ${A.orgId} and check_in = ${day(120)}`;
check("8 the desk sells the type and the system picks the villa", deskRow?.sales_type_id === T.id && [S1, S2, S3].includes(deskRow.villa_id), JSON.stringify(desk));

// ---- 9. what the guest sees ----
const link = async (bookingId: string) => {
  const raw = generateStayToken();
  await sql`insert into guest_stay_tokens (organization_id, booking_id, token_hash, token_prefix, status, expires_at) values (${A.orgId}, ${bookingId}, ${hashStayToken(raw)}, 'x', 'active', now() + interval '200 days')`;
  return raw;
};
const k1 = (await of("K1"))!;
const far = await stays.getGuestStaySummaryByToken(await link(k1.id));
const [codes] = await sql`select count(*)::int as n from smart_lock_access_codes where booking_id = ${k1.id}`;
check("9 early on the guest sees the type and the day the villa is final, and no code is made", far.ok && far.summary.base.villaName === "2-bedroom villa" && far.summary.base.villaCode === null && far.summary.base.villaKnownFrom === day(37) && codes.n === 0, JSON.stringify(far.ok && far.summary.base));
const near = await guest("N1", 3, 5);
const soon = await stays.getGuestStaySummaryByToken(await link(near!.id));
check("9 three days before arrival the guest sees the villa itself", soon.ok && soon.summary.base.villaName === "Villa " + code(near!.villa_id) && soon.summary.base.villaKnownFrom === null, JSON.stringify(soon.ok && soon.summary.base.villaName));

// ---- 10. one villa sold on its own, and the end of a type ----
const own = await setup.linkVilla(who, S3);
check("10 a villa of a type can have its own listing too", own.ok, JSON.stringify(own));
check("10 a type that platforms sell cannot be ended", (await manage.archiveSalesType(who, T.id)).ok === false);
const shown = await overview.listTypeOverviews(A.orgId);
check("10 the page shows villas, their stays and the count", shown.length === 2 && shown.find((t) => t.id === T.id)!.villas.length === 3 && shown.find((t) => t.id === T.id)!.nights.length === 30 && shown.every((t) => t.channels === "live"));
await sql`update villas set status = 'out_of_service' where id = ${S2}`;
await sql`update bookings set status = 'cancelled' where villa_id = ${S2}`;
await run();
await worker.compareNextVilla((await import("../../src/lib/channel-manager/delivery/accounts")).openTransport, T.id);
check("10 a villa taken out of use leaves the count", free(l2, 200) === 2 && fx.roomTypes.get(l2.external_room_type_id)?.count_of_rooms === 2, String(free(l2, 200)));
const still = (await bookings()).find((b) => b.id === fixed);
check("10 the booking of that very villa never moved", still?.villa_id === S1 && still?.sales_type_id === null);

// ---- 11. free villas of each pool in the team's calendar, and one villa for the whole stay ----
const { loadPoolNights } = await import("../../src/features/sales-types/pool-nights");
const { loadCalendarBoard } = await import("../../src/features/calendar/board");
const { requireDb } = await import("../../src/lib/db/client");
await direct(P1, 300, 302);
await direct(P2, 302, 304);
await sql`insert into villa_rate_overrides (organization_id, villa_id, stay_date, closed) values (${A.orgId}, ${P1}, ${day(305)}, true)`;
const seen = (await loadPoolNights(requireDb(), A.orgId, day(299), day(307))).find((x) => x.id === T3.id)!;
const line = seen.nights.map((n) => `${n.free.length}/${n.of}`).join(" ");
check("11 the calendar counts the free villas of a pool, night by night", line === "2/2 1/2 1/2 1/2 1/2 2/2 1/2 2/2", line);
check("11 and says which ones are free", seen.nights[1].free.join() === "P2" && seen.nights[3].free.join() === "P1");
const board = await loadCalendarBoard({ organizationId: A.orgId, from: day(299), to: day(307) });
check("11 both calendars count the same", JSON.stringify(board.pools.find((x) => x.id === T3.id)) === JSON.stringify(seen));
check("11 another company sees none of it", (await loadPoolNights(requireDb(), B.orgId, day(299), day(307))).length === 0);
const deskAsks = (from: number, to: number) => createBookingByTypeAction(null, (() => { const f = new FormData(); for (const [k, v] of Object.entries({ assetTypeId: T3.id, checkIn: day(from), checkOut: day(to), guestName: "Long Guest", adults: "2", grossAmount: "300" })) f.set(k, v); return f; })()).catch((e: { digest?: string; message: string }) => ({ ok: !!e.digest, error: e.message }));
const split = await deskAsks(300, 304);
const none = await sql`select 1 from bookings where organization_id = ${A.orgId} and sales_type_id = ${T3.id} and check_in = ${day(300)}`;
check("11 a stay that would need two villas is refused, though each night has a free one", !split.ok && none.length === 0, JSON.stringify(split));
await deskAsks(302, 304);
const [half] = await sql`select villa_id from bookings where organization_id = ${A.orgId} and sales_type_id = ${T3.id} and check_in = ${day(302)}`;
check("11 the part that fits one villa is taken", half?.villa_id === P1 && (await overlaps()) === 0, code(half?.villa_id));
await sql`update villa_pool_members set from_date = ${day(301)} where villa_id = ${S1}`;
const later = (await loadPoolNights(requireDb(), A.orgId, day(299), day(303))).find((x) => x.id === T.id)!;
check("11 a villa counts from the day it joins the pool", later.nights.map((n) => n.of).join() === "1,1,2,2", later.nights.map((n) => n.of).join());
await done();
