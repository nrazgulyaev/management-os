// A pool of identical villas on the company's own booking site: one listing, free while
// one villa is free for the whole stay, never two villas for one guest.
import { sql, tag, check, done, makeOrg, loginAs, act, fd } from "./_harness/world.mts";

const admin = await import("../../src/features/booking-site/admin-actions");
const adminQ = await import("../../src/features/booking-site/admin-queries");
const site = await import("../../src/features/booking-site/services");
const holds = await import("../../src/features/booking-site/hold");
const pub = await import("../../src/features/direct-booking/public-api");
const pay = await import("../../src/features/direct-booking/stay-payments");
const actions = await import("../../src/features/direct-booking/actions");
const types = await import("../../src/features/sales-types/calendar");
const manage = await import("../../src/features/sales-types/manage");
const { loadAttentionInbox } = await import("../../src/features/attention/attention-store");
const { requireDb } = await import("../../src/lib/db/client");
const { hashHoldToken } = await import("../../src/features/direct-booking/token");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const A = await makeOrg("POOL", "management");
const B = await makeOrg("POOLB", "management");
await sql`insert into booking_channels (key, name, type) values ('direct', 'Direct', 'direct') on conflict do nothing`;
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"po" + tag}, 'Eternal', 'Bali') returning id`;
const villa = async (code: string, bedrooms: number, rate: number) => {
  const [v] = await sql`insert into villas (project_id, slug, unit_code, name, bedrooms, status, asset_type_id) values (${p.id}, ${code.toLowerCase() + tag}, ${code}, ${"Villa " + code}, ${bedrooms}, 'ready', (select id from asset_types limit 1)) returning id`;
  await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${A.orgId}, ${"PR" + code + tag}, 'R', 'villa', ${v.id}, ${rate}, 'USD', 'active')`;
  return v.id as string;
};
const [P1, P2, solo] = [await villa("P1", 3, 30000), await villa("P2", 3, 99900), await villa("Q1", 2, 20000)];
loginAs(A);
const made = await manage.createSalesType({ organizationId: A.orgId, userId: A.userId }, { name: "3-bedroom villa", poolId: null, villaIds: [P1, P2], leadVillaId: P1, settleDays: 3 });
check("the pool is made", made.ok, JSON.stringify(made));
const [T] = await sql`select id from villa_sales_types where organization_id = ${A.orgId}`;
const slug = `pool-${tag}`;
const form = (o: Record<string, string>, ids: string[]) => {
  const f = fd(o);
  for (const id of ids) f.append("villaIds", id);
  return f;
};

// ── the manager's side ───────────────────────────────────────────────────────
const choices = await adminQ.villaChoices(A.orgId);
check("settings: the pool is one choice", choices.length === 2 && choices.find((c) => c.id === P1)?.name === "3-bedroom villa" && choices.find((c) => c.id === P1)?.sameVillas === 2, JSON.stringify(choices));
await admin.saveSiteAction(null, form({ slug, title: "Eternal" }, [P1, solo]));
await sql`insert into org_work_tools (organization_id, booking_site) values (${A.orgId}, true)`;
(globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = undefined;
const S = (await site.getPublicSite(slug))!;
await sql`update org_booking_sites set villa_ids = ${[P1, P2, solo]} where organization_id = ${A.orgId}`;
check("site: villas ticked before the pool became one listing", (await site.getPublicSite(slug))!.villaIds.length === 2);

// ── search ───────────────────────────────────────────────────────────────────
const search = async (f: number, t: number) => (await site.searchStays(S, { checkIn: day(f), checkOut: day(t), guests: 2 })).free.find((x) => x.villa.id === P1);
const direct = async (villaId: string, f: number, t: number) =>
  (await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, gross_amount, currency) values (${A.orgId}, ${villaId}, ${"D" + Math.random().toString(36).slice(2, 10)}, 'confirmed', ${day(f)}, ${day(t)}, ${t - f}, 100, 'USD') returning id`)[0].id as string;
const first = await search(20, 24);
check("search: the pool under its own name", first?.villa.name === "3-bedroom villa" && first.villa.sameVillas === 2);
check("search: at the main villa's price", first?.stay.totalMinor === 120000n, String(first?.stay.totalMinor));
check("search: two villas are free", site.leastFree(first!.stay.villasFree!) === 2);
await direct(P1, 20, 22);
const one = await search(20, 24);
check("search: main villa taken, still on sale, one left", !!one && site.leastFree(one.stay.villasFree!) === 1);
await direct(P2, 22, 24);
check("search: free every night but in two villas: not sold", (await search(20, 24)) === undefined);
const quotes = await site.quoteVillas(A.orgId, [{ id: P1, projectId: p.id }], day(20), day(24));
check("search: and the guest is told why", quotes.get(P1)?.split === true && !quotes.get(P1)?.available);
const month = (await site.quoteVillas(A.orgId, [{ id: P1, projectId: p.id }], day(20), day(24), { ignoreStayLimits: true, window: true })).get(P1);
check("calendar: those nights still show as open", month!.nightly.every((n) => n.available));
check("search: a part of them that fits one villa is sold", !!(await search(20, 22)) && !!(await search(22, 24)));
const units = await types.typeNights(requireDb(), (await types.getSalesType(requireDb(), A.orgId, T.id))!, { from: day(40), to: day(43) });
check("count: the same as the platforms get", units.every((n) => n.units === 2));

// ── two guests at once, then a third ─────────────────────────────────────────
let ip = 0;
const who = () => ({ ip: `10.9.0.${++ip}`, userAgent: "t" });
const book = (f: number, t: number, coupon?: string) => holds.createSiteHold(S, { villaId: P1, checkIn: day(f), checkOut: day(t), guests: 2, coupon }, who());
const holdOf = async (r: { ok: boolean; token?: string }) => (await sql`select * from direct_booking_holds where hold_token_hash = ${hashHoldToken(r.token ?? "")}`)[0];
const three = await Promise.all([book(40, 43), book(41, 44), book(40, 44)]);
const got = await Promise.all(three.filter((r) => r.ok).map((r) => holdOf(r as { ok: true; token: string })));
check("hold: three at once, two villas, two guests", got.length === 2 && got[0].villa_id !== got[1].villa_id, JSON.stringify(three));
check("hold: the third hears that the dates are taken", three.some((r) => !r.ok && r.problem === "unavailable"));
check("hold: the price is the main villa's in either villa", got.every((h) => BigInt(h.total_minor) === 30000n * BigInt(h.nights)));
check("hold: a night both villas are taken is closed", (await search(41, 42)) === undefined);

// ── the guest and the villa's name ───────────────────────────────────────────
const token = (three.find((r) => r.ok) as { token: string }).token;
check("guest: sees the pool, not the villa", (await pay.getStayPayment(token))?.villaName === "3-bedroom villa");
const sent = await pub.handleSubmitHold({ token, input: { guestFirstName: "Ann", guestLastName: "Lee", guestEmail: "ann@example.test", guestCount: 2, termsAccepted: true } });
check("request: sent", sent.status === 200);
const [note] = await sql`select title, payload from notification_queue where organization_id = ${A.orgId} and payload->>'role' = 'operations_manager'`;
check("request: the operations manager is told", !!note && note.title.includes("3-bedroom villa"), JSON.stringify(note));
const seen = await loadAttentionInbox(A.orgId, null, { requests: true });
check("request: waits in what needs attention", seen.failedSources.length === 0 && seen.visible.filter((i) => i.kind === "booking_request").length === 1, JSON.stringify(seen.failedSources));
check("request: hidden from roles that do not answer", !(await loadAttentionInbox(A.orgId, null, {})).visible.some((i) => i.kind === "booking_request"));
check("request: not seen by another company", !(await loadAttentionInbox(B.orgId, null, { requests: true })).visible.some((i) => i.kind === "booking_request"));

// ── the operations manager books it ──────────────────────────────────────────
loginAs(A);
const [req] = await sql`select id from direct_booking_requests where organization_id = ${A.orgId}`;
const booked = await act(() => actions.convertDirectBookingRequestToBookingAction(null, fd({ id: req.id, finalStatus: "confirmed", convertWithoutDeposit: "true" })));
const [bk] = await sql`select * from bookings where organization_id = ${A.orgId} and sales_type_id = ${T.id}`;
check("booking: made as the pool's", !!bk, JSON.stringify(booked));
check("guest: still sees the pool while the villa can change", (await pay.getStayPayment(token))?.villaName === "3-bedroom villa");
await sql`update bookings set villa_pinned_at = now() where id = ${bk.id}`;
const named = await pay.getStayPayment(token);
check("guest: sees the villa once it is final", named?.villaName === (bk.villa_id === P1 ? "Villa P1" : "Villa P2"), named?.villaName);
await sql`update bookings set villa_pinned_at = null where id = ${bk.id}`;

// ── a booking still far away makes room ──────────────────────────────────────
const typed = async (villaId: string, f: number, t: number) => {
  const id = await direct(villaId, f, t);
  await sql`update bookings set sales_type_id = ${T.id} where id = ${id}`;
  return id;
};
const a1 = await typed(P1, 60, 63);
await typed(P2, 63, 66);
const room = await book(60, 66);
check("room: one villa for the whole stay after another booking moved", room.ok, JSON.stringify(room));
const [moved] = await sql`select villa_id from bookings where id = ${a1}`;
const roomHold = room.ok ? await holdOf(room) : null;
const clash = (await sql`select count(*)::int as n from bookings where villa_id = ${roomHold?.villa_id ?? null} and check_in < ${day(66)} and check_out > ${day(60)} and status = 'confirmed'`)[0].n;
check("room: nobody shares a night with the new guest", !!roomHold && clash === 0, JSON.stringify([moved, clash]));

// ── a villa closed by hand, a coupon, an old link ────────────────────────────
await sql`insert into villa_rate_overrides (organization_id, villa_id, stay_date, closed) values (${A.orgId}, ${P1}, ${day(80)}, true)`;
const closedOne = await search(80, 82);
check("closed: the main villa closed by hand closes only itself", !!closedOne && site.leastFree(closedOne.stay.villasFree!) === 1);
const c1 = await book(80, 82);
check("closed: the guest gets the open villa", c1.ok && (await holdOf(c1)).villa_id === P2);
check("closed: a closed villa is never given to a site guest", !(await book(80, 82)).ok);
await admin.saveCouponAction(null, form({ code: "POOL", kind: "percent", percent: "10" }, [P1]));
await sql`update booking_coupons set villa_ids = ${[P2]} where organization_id = ${A.orgId}`;
const cut = await book(90, 92, "pool");
check("coupon: for one villa of the pool works for the pool", cut.ok && BigInt((await holdOf(cut)).total_minor) === 54000n, JSON.stringify(cut));
const offer = await admin.createOfferAction(null, fd({ villaId: P1, checkIn: day(100), checkOut: day(103), price: "500", expiresOn: day(50) }));
const offered = await holds.createOfferHold(S, { token: offer!.link!.split("/").at(-1)!, guests: 2 }, who());
check("offer: a pool can be offered", offered.ok && BigInt((await holdOf(offered)).total_minor) === 50000n, JSON.stringify([offer, offered]));

// ── a villa without a pool is as before ──────────────────────────────────────
const alone = await holds.createSiteHold(S, { villaId: solo, checkIn: day(40), checkOut: day(42), guests: 2 }, who());
check("single villa: held as itself, under its name", alone.ok && (await pay.getStayPayment(alone.token))?.villaName === "Villa Q1");
await done();
