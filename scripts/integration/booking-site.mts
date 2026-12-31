// The company's own booking site: search, villa, hold, details, payment, confirmation,
// coupons, personal offers. The payment provider is a stand-in, the database is local.
import { sql, tag, check, done, makeOrg, loginAs, act, fd } from "./_harness/world.mts";
import { FakeXendit } from "./_harness/fake-xendit.mts";

const fx = new FakeXendit();
fx.install();
const admin = await import("../../src/features/booking-site/admin-actions");
const adminQ = await import("../../src/features/booking-site/admin-queries");
const site = await import("../../src/features/booking-site/services");
const holds = await import("../../src/features/booking-site/hold");
const guest = await import("../../src/features/booking-site/guest-actions");
const conn = await import("../../src/lib/payment-processors/connection-actions");
const pub = await import("../../src/features/direct-booking/public-api");
const pay = await import("../../src/features/direct-booking/stay-payments");
const { loadChannelNights } = await import("../../src/features/dynamic-pricing/services");
const { generateStatementForOwnerVilla } = await import("../../src/features/finance/statement-generation");
const { hashHoldToken } = await import("../../src/features/direct-booking/token");
const sitemap = (await import("../../src/app/(public)/book/sitemap")).default;
const hook = await import("../../src/app/api/webhooks/xendit/route");
const { NextRequest } = await import("next/server");

const A = await makeOrg("SITE", "management");
const B = await makeOrg("SITEB", "management");
await sql`insert into booking_channels (key, name, type) values ('direct', 'Direct', 'direct') on conflict do nothing`;
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
let n = 0;
async function villa(org: string, rate: number, name: string) {
  const k = `${tag}${++n}`;
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${"sp" + k}, 'P', 'Bali') returning id`;
  const [v] = await sql`insert into villas (project_id, slug, unit_code, name, asset_type_id) values (${p.id}, ${"sv" + k}, ${"S" + k}, ${name}, (select id from asset_types limit 1)) returning id`;
  const [r] = await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${org}, ${"SR" + k}, 'R', 'villa', ${v.id}, ${rate}, 'IDR', 'active') returning id`;
  await sql`insert into pricing_day_of_week_rules (organization_id, rule_set_id, weekday, modifier_type, modifier_value_numeric) values (${org}, ${r.id}, 6, 'percent', 0.2)`;
  return v.id as string;
}
const v1 = await villa(A.orgId, 150000000, "Sea villa");
const v2 = await villa(A.orgId, 90000000, "Garden villa");
const vB = await villa(B.orgId, 1000000, "Foreign villa");
const slug = `stay-${tag}`;
const anon = () => ((globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = undefined);
const form = (o: Record<string, string>, villaIds: string[] = []) => {
  const f = fd(o);
  for (const id of villaIds) f.append("villaIds", id);
  return f;
};

// ── setting up ───────────────────────────────────────────────────────────────
loginAs(A);
const saved = await admin.saveSiteAction(null, form({ slug, title: "Sea Stays", intro_en: "Welcome", defaultLanguage: "en" }, [v1, v2, vB]));
check("settings: saved", !!saved?.ok, JSON.stringify(saved));
const row = (await adminQ.siteOf(A.orgId))!;
check("settings: another company's villa is not listed", row.villaIds.length === 2 && !row.villaIds.includes(vB));
check("settings: not shown to search engines unless asked", row.indexing === false);
check("settings: reserved address refused", !!(await admin.saveSiteAction(null, form({ slug: "hold", title: "x" })))?.error);
loginAs(B);
check("settings: an address has one owner", !!(await admin.saveSiteAction(null, form({ slug, title: "Copy" })))?.error);
anon();
check("off: no site for a visitor", (await site.getPublicSite(slug)) === null);
check("unknown address: no site", (await site.getPublicSite("nothing-here")) === null);
loginAs(B);
check("off: another company's manager sees nothing", (await site.getPublicSite(slug)) === null);
loginAs(A);
const preview = await site.getPublicSite(slug);
check("off: the owner can preview", preview?.preview === true);
check("off: nothing can be booked from a preview", !(await holds.createSiteHold(preview!, { villaId: v1, checkIn: "2027-04-01", checkOut: "2027-04-04", guests: 2 }, { ip: "10.1.0.1", userAgent: "t" })).ok);
await sql`insert into org_work_tools (organization_id, booking_site) values (${A.orgId}, true)`;
anon();
const S = (await site.getPublicSite(slug))!;
check("on: a visitor sees it", !!S && !S.preview);
check("sitemap: a site that did not ask is absent", !(await sitemap()).some((u) => u.url.includes(slug)));

// ── search and price ─────────────────────────────────────────────────────────
const dates = { checkIn: "2027-04-02", checkOut: "2027-04-06" };
const found = await site.searchStays(S, { ...dates, guests: 2 });
check("search: both villas, cheapest first", found.free.length === 2 && found.free[0].villa.id === v2, JSON.stringify(found.free.map((f) => f.villa.name)));
check("search: never another company's villa", (await site.loadVillas(A.orgId, [vB])).length === 0);
for (const f of found.free) {
  const channel = await loadChannelNights({ villaId: f.villa.id, organizationId: A.orgId, from: dates.checkIn, to: dates.checkOut, channelKeys: ["direct"] });
  const sum = channel!.byChannel.get("direct")!.reduce((s, x) => s + x.priceMinor!, 0n);
  check(`price: the site equals the direct channel (${f.villa.name})`, sum === f.stay.totalMinor, `${sum} ${f.stay.totalMinor}`);
}
check("search: the weekend rule is in the price", found.free[1].stay.totalMinor > 600000000n);

// ── a request while online payment is off: the team has a day to answer ───────
{
  const asked = await holds.createSiteHold(S, { villaId: v1, checkIn: "2027-05-10", checkOut: "2027-05-13", guests: 2 }, { ip: "10.3.0.1", userAgent: "t" });
  const hours = async () => Number((await sql`select extract(epoch from expires_at - now()) / 3600 as h from direct_booking_holds where hold_token_hash = ${hashHoldToken(asked.ok ? asked.token : "")}`)[0].h);
  check("request: the hold starts at 15 minutes", asked.ok && (await hours()) < 0.26);
  const sent = asked.ok ? await pub.handleSubmitHold({ token: asked.token, input: { guestFirstName: "Ann", guestEmail: "ask@example.test", guestCount: 2, termsAccepted: true } }) : null;
  check("request: once sent, the nights stay held for 24 hours", sent?.status === 200 && Math.abs((await hours()) - 24) < 0.1, String(await hours()));
  check("request: nobody else can take them meanwhile", !(await holds.createSiteHold(S, { villaId: v1, checkIn: "2027-05-11", checkOut: "2027-05-12", guests: 2 }, { ip: "10.3.0.2", userAgent: "t" })).ok);
}

// ── payment account, through the providers screen ────────────────────────────
loginAs(A);
const account = { provider: "xendit" as const, accountName: "Main", callbackToken: fx.token, mode: "test" as const };
const wrongMode = await conn.createPaymentConnectionAction({ organizationId: A.orgId, data: { ...account, secretKey: fx.key, mode: "live" } });
check("provider: a test key is not saved as live", !wrongMode.ok);
const bad = await conn.createPaymentConnectionAction({ organizationId: A.orgId, data: { ...account, secretKey: "xnd_development_wrong" } });
const badTest = bad.ok ? await conn.testPaymentConnectionAction({ connectionId: bad.connectionId }) : null;
check("provider: a wrong key fails its test", !!badTest?.ok && !badTest.connected, JSON.stringify([bad, badTest]));
const good = await conn.createPaymentConnectionAction({ organizationId: A.orgId, data: { ...account, secretKey: fx.key } });
const goodTest = good.ok ? await conn.testPaymentConnectionAction({ connectionId: good.connectionId }) : null;
check("provider: the right key under the same label connects", !!goodTest?.ok && goodTest.connected, JSON.stringify([good, goodTest]));
check("provider: a working account is not overwritten", !(await conn.createPaymentConnectionAction({ organizationId: A.orgId, data: { ...account, secretKey: fx.key } })).ok);
check("rules: saved", !!(await admin.savePaymentRulesAction(null, fd({ chargeMode: "full", paymentWindowMinutes: 60 })))?.ok);
check("rules: the screen sees the tested account", (await adminQ.paymentRules(A.orgId)).account?.mode === "test");
await sql`update org_work_tools set online_payments = true where organization_id = ${A.orgId}`;
anon();

// ── hold, details, payment, confirmation ─────────────────────────────────────
let ip = 0;
const who = () => ({ ip: `10.2.0.${++ip}`, userAgent: "t" });
const book = (villaId: string, checkIn: string, checkOut: string, coupon?: string) => holds.createSiteHold(S, { villaId, checkIn, checkOut, guests: 2, coupon }, who());
const holdOf = async (token: string) => (await sql`select * from direct_booking_holds where hold_token_hash = ${hashHoldToken(token)}`)[0];
const submit = (token: string) => pub.handleSubmitHold({ token, input: { guestFirstName: "Ann", guestEmail: `g${++ip}@example.test`, guestCount: 2, termsAccepted: true } });
const webhook = (payload: unknown) => hook.POST(new NextRequest("http://x/api/webhooks/xendit", { method: "POST", body: JSON.stringify(payload), headers: { "x-callback-token": fx.token } }));

check("hold: a villa of another company is refused", !(await book(vB, "2027-04-02", "2027-04-06")).ok);
const one = await book(v1, dates.checkIn, dates.checkOut);
const token = one.ok ? one.token : "";
const hold = await holdOf(token);
check("hold: at the price the search showed", !!hold && BigInt(hold.total_minor) === found.free[1].stay.totalMinor);
check("hold: the dates leave the search", !(await site.searchStays(S, { ...dates, guests: 2 })).free.some((f) => f.villa.id === v1));
check("details: accepted", (await submit(token)).status === 200);
check("payment: not confirmed before paying", (await pay.getStayPayment(token))?.state === "ready_to_pay");
const started = await guest.payStayAction({ token, lang: "ru" });
const invoice = [...fx.invoices.values()].at(-1)!;
check("payment: the provider page returns to ours", started.ok && String(invoice.success_redirect_url).includes(`/book/hold/${token}/payment?lang=ru`), JSON.stringify(started));
check("payment: waiting is not confirmed", (await pay.getStayPayment(token))?.state === "waiting");
await webhook(fx.paid(invoice.id));
check("confirmed: after the verified webhook", (await pay.getStayPayment(token))?.state === "confirmed");

// ── coupons ──────────────────────────────────────────────────────────────────
loginAs(A);
check("coupon: created", !!(await admin.saveCouponAction(null, fd({ code: "ten", kind: "percent", percent: 10, maxUses: 1 })))?.ok);
check("coupon: one code per company", !!(await admin.saveCouponAction(null, fd({ code: "TEN", kind: "percent", percent: 50 })))?.error);
check("coupon: 100% is not possible", !!(await admin.saveCouponAction(null, fd({ code: "FREE", kind: "percent", percent: 100 })))?.error);
await admin.saveCouponAction(null, fd({ code: "HUGE", kind: "fixed", amount: "999999999", currency: "IDR" }));
anon();
const huge = await book(v2, "2027-05-01", "2027-05-03", "huge");
check("coupon: a total of zero or less is refused", !huge.ok && huge.problem === "coupon_too_large", JSON.stringify(huge));
const race = await Promise.all([book(v1, "2027-06-01", "2027-06-04", "ten"), book(v2, "2027-06-01", "2027-06-04", "ten")]);
const won = race.find((r) => r.ok);
check("coupon: two at once, one use", race.filter((r) => r.ok).length === 1 && race.some((r) => !r.ok && r.problem === "coupon_used_up"), JSON.stringify(race));
const wonToken = won?.ok ? won.token : "";
const h = await holdOf(wonToken);
check("coupon: the hold keeps the breakdown", !!h.coupon_id && h.quote_snapshot_json?.couponCode === "TEN" && BigInt(h.quote_snapshot_json.discountMinor) > 0n);
await pub.handleCancelHold(wonToken);
const again = await book(v1, "2027-07-01", "2027-07-04", "ten");
check("coupon: a cancelled hold frees the use", again.ok, JSON.stringify(again));
const aToken = again.ok ? again.token : "";
await submit(aToken);
await guest.payStayAction({ token: aToken, lang: "en" });
await webhook(fx.paid([...fx.invoices.values()].at(-1)!.id));
const paid = await holdOf(aToken);
const [req] = await sql`select booking_id from direct_booking_requests where hold_id = ${paid.id}`;
const [bk] = await sql`select gross_amount from bookings where id = ${req.booking_id}`;
const minor = (s: string) => BigInt(s.replace(".", ""));
check("money: booking equals the discounted hold", minor(bk.gross_amount) === BigInt(paid.total_minor), `${bk.gross_amount} ${paid.total_minor}`);
const [owner] = await sql`insert into owners (organization_id, display_name, email, commission_pct) values (${A.orgId}, 'Owner', ${"o" + tag + "@example.test"}, 0.25) returning id`;
await sql`insert into ownership_shares (owner_id, organization_id, villa_id, share_percent, model, starts_on, status) values (${owner.id}, ${A.orgId}, ${v1}, 100, 'individual', '2026-01-01', 'active')`;
await act(() => generateStatementForOwnerVilla(A.orgId, owner.id, v1, "2027-07-01"));
const [line] = await sql`select amount_minor from statement_lines where source_id = ${req.booking_id} and line_type = 'revenue'`;
check("money: the owner's report agrees", !!line && BigInt(line.amount_minor) === BigInt(paid.total_minor), String(line?.amount_minor));

// ── personal offer ───────────────────────────────────────────────────────────
loginAs(A);
const offerForm = { villaId: v2, checkIn: "2027-08-01", checkOut: "2027-08-04", price: "1500000", expiresOn: "2027-07-01" };
check("offer: not for another company's villa", !!(await admin.createOfferAction(null, fd({ ...offerForm, villaId: vB })))?.error);
const offer = await admin.createOfferAction(null, fd(offerForm));
check("offer: created with a link", !!offer?.link, JSON.stringify(offer));
const offerToken = offer!.link!.split("/").at(-1)!;
const listed = await adminQ.listOffers(A.orgId);
check("offer: the list rebuilds the same link", listed[0]?.path === offer!.link && listed[0].state === "open");
loginAs(B);
check("offer: another company cannot withdraw it", !(await admin.revokeOfferAction({ id: listed[0].id })).ok);
anon();
const o1 = await holds.createOfferHold(S, { token: offerToken, guests: 2 }, who());
const o2 = await holds.createOfferHold(S, { token: offerToken, guests: 2 }, who());
check("offer: opening again replaces the unsent hold", o1.ok && o2.ok, JSON.stringify([o1, o2]));
const oToken = o2.ok ? o2.token : "";
check("offer: the hold has the offer price", BigInt((await holdOf(oToken)).total_minor) === 150000000n);
await submit(oToken);
const busy = await holds.createOfferHold(S, { token: offerToken, guests: 2 }, who());
check("offer: a second stay is not held", !busy.ok && busy.problem === "offer_busy", JSON.stringify(busy));
await sql`update booking_offers set expires_on = '2026-01-01' where id = ${listed[0].id}`;
const late = await holds.createOfferHold(S, { token: offerToken, guests: 2 }, who());
check("offer: ends at its date", !late.ok && late.problem === "offer_over");
const latePay = await guest.payStayAction({ token: oToken, lang: "en" });
check("offer: an ended offer is not paid", !latePay.ok && latePay.error === "offer_over");
check("offer: a made-up link finds nothing", (await site.findOffer(A.orgId, "x".repeat(43))) === null);

// ── the guest's button, search engines, another company, off again ───────────
const went = await act(() => guest.bookStayAction(fd({ slug, lang: "id", villaId: v1, in: "2027-09-01", out: "2027-09-03", guests: 2 })));
check("button: leads to the hold page", /^\/book\/hold\/[^?]+\?lang=id$/.test(went.redirect ?? ""), JSON.stringify(went));
const back = await act(() => guest.bookStayAction(fd({ slug, lang: "en", villaId: v1, in: "2027-09-01", out: "2027-09-03", guests: 2 })));
check("button: taken dates come back with the reason", (back.redirect ?? "").includes("problem=unavailable"), JSON.stringify(back));
loginAs(B);
check("other company: none of this is visible to it", (await adminQ.listCoupons(B.orgId)).length === 0 && (await adminQ.listOffers(B.orgId)).length === 0 && (await adminQ.villaChoices(B.orgId)).every((v) => v.id === vB));
await sql`update org_booking_sites set indexing = true where organization_id = ${A.orgId}`;
const urls = (await sitemap()).filter((u) => u.url.includes(slug));
check("sitemap: the asking site with its villas and languages", urls.length === 3 && Object.keys(urls[0].alternates!.languages!).length === 3);
await sql`update org_work_tools set booking_site = false where organization_id = ${A.orgId}`;
anon();
check("switched off again: no site, not in the sitemap", (await site.getPublicSite(slug)) === null && !(await sitemap()).some((u) => u.url.includes(slug)));
await done();
