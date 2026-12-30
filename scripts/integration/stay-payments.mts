// A guest pays for a direct stay: page, verified webhook, booking, refund. The payment
// provider is a stand-in (_harness/fake-xendit.mts), the database is local.
import { sql, tag, check, done, makeOrg, loginAs, act } from "./_harness/world.mts";
import { FakeXendit } from "./_harness/fake-xendit.mts";

process.env.RESEND_API_KEY = "re_test_key";
const fx = new FakeXendit();
fx.install();
const { sealCredentials } = await import("../../src/lib/secure-connection-credentials");
const pub = await import("../../src/features/direct-booking/public-api");
const pay = await import("../../src/features/direct-booking/stay-payments");
const dep = await import("../../src/features/direct-booking/deposit-actions");
const { convertRequestToBooking } = await import("../../src/features/direct-booking/convert");
const { runDirectBookingExpiry } = await import("../../src/features/direct-booking/expiry");
const { generateStatementForOwnerVilla } = await import("../../src/features/finance/statement-generation");
const hook = await import("../../src/app/api/webhooks/xendit/route");
const { NextRequest } = await import("next/server");

const A = await makeOrg("PAY", "management");
const B = await makeOrg("PAYB", "management");
await sql`insert into booking_channels (key, name, type) values ('direct', 'Direct', 'direct') on conflict do nothing`;
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
let n = 0;
async function villa(org: string, currency: string, rate: number) {
  const k = `${tag}${++n}`;
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${"pp" + k}, 'P', 'Bali') returning id`;
  const [v] = await sql`insert into villas (project_id, slug, unit_code, name, asset_type_id) values (${p.id}, ${"pv" + k}, ${"V" + k}, 'Sea villa', (select id from asset_types limit 1)) returning id`;
  await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${org}, ${"PR" + k}, 'R', 'villa', ${v.id}, ${rate}, ${currency}, 'active')`;
  return v.id as string;
}
const vIdr = await villa(A.orgId, "IDR", 150000033);
const vUsd = await villa(A.orgId, "USD", 20033);
const connect = (org: string, token: string) =>
  sql`insert into payment_processor_connections (organization_id, provider, external_account_id, mode, status, credentials) values (${org}, 'xendit', ${"x" + org}, 'test', 'active', ${JSON.stringify(sealCredentials({ provider: "xendit", secretKey: fx.key, callbackToken: token, mode: "test" }))}::text::jsonb)`;
await connect(A.orgId, fx.token);
await connect(B.orgId, "other-token");

let ip = 0;
async function book(villaId: string, from: string, to: string, extend = true) {
  const h = await pub.handleCreateHold({ input: { villaId, checkIn: from, checkOut: to, guestCount: 2 }, ip: `10.0.0.${++ip}`, userAgent: "t" });
  if (!h.ok) return { token: "", refused: String(h.body.reason) };
  const token = String(h.body.holdToken);
  if (extend) {
    const s = await pub.handleSubmitHold({ token, input: { guestFirstName: "Ann", guestEmail: `g${ip}@example.test`, guestCount: 2, termsAccepted: true } });
    if (s.status !== 200) throw new Error("submit " + JSON.stringify(s.body));
  }
  return { token, refused: "" };
}
const post = async (payload: unknown, token = fx.token) => {
  const r = await hook.POST(new NextRequest("http://x/api/webhooks/xendit", { method: "POST", body: JSON.stringify(payload), headers: { "x-callback-token": token } }));
  return r.status;
};
const start = (token: string) => pay.startStayPayment({ token, returnUrl: "https://app.example.test/back", lang: "ru" });
const lastInvoice = () => [...fx.invoices.values()].at(-1)!;
const depositOf = async (token: string) => {
  const { hashHoldToken } = await import("../../src/features/direct-booking/token");
  const [d] = await sql`select d.*, h.status as hold_status, h.expires_at as hold_until, h.total_minor, r.status as req_status, r.booking_id from direct_booking_holds h left join direct_booking_requests r on r.hold_id = h.id left join direct_booking_deposits d on d.request_id = r.id where h.hold_token_hash = ${hashHoldToken(token)}`;
  return d;
};
const bookingOf = async (id: string) => (await sql`select * from bookings where id = ${id}`)[0];
const received = async (id: string) => String((await sql`select coalesce(sum(amount), 0)::text as s from booking_payments where booking_id = ${id} and status = 'captured'`)[0].s);

// ── switched off ─────────────────────────────────────────────────────────────
const off = await book(vIdr, "2027-03-01", "2027-03-03");
check("off: the guest is told a manager answers", (await pay.getStayPayment(off.token))?.state === "by_manager");
check("off: no payment page", !(await start(off.token)).ok && fx.invoices.size === 0);
await sql`insert into org_work_tools (organization_id, online_payments) values (${A.orgId}, true), (${B.orgId}, true)`;
const goodKeys = (await sql`select credentials from payment_processor_connections where organization_id = ${A.orgId}`)[0].credentials;
await sql`update payment_processor_connections set credentials = ${JSON.stringify({ ...goodKeys, c: "A".repeat(80) })}::text::jsonb where organization_id = ${A.orgId}`;
check("unreadable keys: a manager answers, no crash", (await pay.getStayPayment(off.token))?.state === "by_manager" && !(await start(off.token)).ok);
await sql`update payment_processor_connections set credentials = ${JSON.stringify(goodKeys)}::text::jsonb where organization_id = ${A.orgId}`;

// ── the whole way in rupiah ──────────────────────────────────────────────────
const one = await book(vIdr, "2027-04-01", "2027-04-04");
let view = (await pay.getStayPayment(one.token))!;
check("price: total equals the hold", view.state === "ready_to_pay" && view.dueNowMinor === view.totalMinor && view.laterMinor === "0", JSON.stringify(view));
check("price: whole rupiah on the page, less than one rupiah above", BigInt(view.charge!.amountMinor) % 100n === 0n && BigInt(view.charge!.amountMinor) - BigInt(view.dueNowMinor) < 100n);
const [p1, p2] = await Promise.all([start(one.token), start(one.token)]);
check("page: two taps make one page", fx.invoices.size === 1 && (p1.ok || p2.ok), JSON.stringify([p1, p2]));
const again = await start(one.token);
check("page: opening again gives the same page", again.ok && again.checkoutUrl === lastInvoice().invoice_url && fx.invoices.size === 1);
let d = await depositOf(one.token);
check("page: the nights are held longer than the page lives", new Date(d.hold_until).getTime() > Date.parse(lastInvoice().expiry_date));
view = (await pay.getStayPayment(one.token))!;
check("return to our page confirms nothing", view.state === "waiting" && !view.bookingCode && d.req_status === "submitted");
const inv1 = lastInvoice().id as string;
check("webhook: a wrong token is refused", (await post(fx.paid(inv1), "nope")) === 401 && (await depositOf(one.token)).status !== "paid");
check("webhook: another company's token is refused", (await post(fx.paid(inv1), "other-token")) === 401);
check("webhook: a short payment does not confirm", (await post(fx.paid(inv1, { paid_amount: 1000 }))) === 422 && !(await depositOf(one.token)).booking_id);
const both = await Promise.all([post(fx.paid(inv1)), post(fx.paid(inv1))]);
check("webhook: two at once are both answered", both.every((s) => s === 200), both.join());
check("webhook: a later repeat is answered", (await post(fx.paid(inv1))) === 200 && (await post(fx.paid(inv1, { status: "SETTLED" }))) === 200);
d = await depositOf(one.token);
const b1 = await bookingOf(d.booking_id);
check("booking: confirmed without a manager", b1?.status === "confirmed" && d.status === "paid" && d.hold_status === "converted");
check("booking: one booking, one payment row", (await sql`select count(*)::int as n from bookings where villa_id = ${vIdr}`)[0].n === 1 && (await sql`select count(*)::int as n from booking_payments where booking_id = ${b1.id}`)[0].n === 1);
check("letter: one, in the guest's language, with the booking number", fx.letters.length === 1 && /подтверждена/.test(fx.letters[0].subject) && fx.letters[0].text.includes(b1.booking_code), JSON.stringify(fx.letters.map((l) => l.subject)));
const cents = (s: string) => BigInt(s.replace(".", ""));
check("money: booking = payment = hold to the last unit", cents(b1.gross_amount) === BigInt(d.total_minor) && cents(await received(b1.id)) === BigInt(d.total_minor), `${b1.gross_amount} ${await received(b1.id)} ${d.total_minor}`);
check("guest sees the booking", (await pay.getStayPayment(one.token))?.state === "confirmed");
check("nights are closed for the next guest", (await book(vIdr, "2027-04-02", "2027-04-05", false)).refused !== "");

// ── the owner's report ───────────────────────────────────────────────────────
const [owner] = await sql`insert into owners (organization_id, display_name, email, commission_pct) values (${A.orgId}, 'Owner One', 'o@example.test', 0.25) returning id`;
await sql`insert into ownership_shares (owner_id, organization_id, villa_id, share_percent, model, starts_on, status) values (${owner.id}, ${A.orgId}, ${vIdr}, 100, 'individual', '2026-01-01', 'active')`;
const st = await act(() => generateStatementForOwnerVilla(A.orgId, owner.id, vIdr, "2027-04-01"));
const [line] = await sql`select amount_minor, currency from statement_lines where source_id = ${b1.id} and line_type = 'revenue'`.catch(() => [undefined]);
check("owner's report shows the same amount", !!line && BigInt(line.amount_minor) === BigInt(d.total_minor), `${st.error ?? ""} ${JSON.stringify(st.result ?? null, (_k, v) => (typeof v === "bigint" ? String(v) : v))?.slice(0, 200)} ${line?.amount_minor}`);

// ── refund ───────────────────────────────────────────────────────────────────
loginAs(A);
const paidMinor = BigInt(d.amount_minor);
const part = await dep.requestRefundAction({ depositId: d.id, amountMinor: "100000000", reason: "One night less" });
check("refund: waits for the provider", part.ok && part.status === "processing", JSON.stringify(part));
check("refund: more than was paid is refused", !(await dep.requestRefundAction({ depositId: d.id, amountMinor: paidMinor.toString(), reason: "All of it" })).ok);
const ref1 = fx.refunds[0].reference_id;
check("refund: not counted before the provider says so", cents(await received(b1.id)) === paidMinor);
check("refund webhook: a wrong token is refused", (await post(fx.refundEvent(ref1), "nope")) === 401);
check("refund webhook: a wrong amount is refused", (await post(fx.refundEvent(ref1, "refund.succeeded", { amount: 5 }))) === 422);
await post(fx.refundEvent(ref1));
await post(fx.refundEvent(ref1));
check("refund: done once, the rest is still paid", cents(await received(b1.id)) === paidMinor - 100000000n && (await depositOf(one.token)).status === "paid", await received(b1.id));
fx.loseRefundAnswer = true;
const lost = await dep.requestRefundAction({ depositId: d.id, amountMinor: (paidMinor - 100000000n).toString(), reason: "Guest cancelled" });
check("refund: a lost answer is said honestly", lost.ok && lost.status === "sending");
const [r2] = await sql`select id from payment_refunds where deposit_id = ${d.id} and status = 'sending'`;
const asked = await dep.askRefundAgainAction({ refundId: r2.id });
check("refund: asked again, never sent twice", asked.ok && asked.status === "processing" && fx.refunds.length === 2, JSON.stringify(asked));
await post(fx.refundEvent(r2.id));
d = await depositOf(one.token);
check("refund: all refunds together equal the charge", fx.refunds.reduce((s, r) => s + BigInt(Math.round(r.amount * 100)), 0n) === BigInt(d.charge_amount_minor), fx.refunds.map((r) => r.amount).join());
check("refund: nothing left on the booking, payment is returned", cents(await received(b1.id)) === 0n && d.status === "refunded");
check("refund: a late repeat of the payment changes nothing", (await post(fx.paid(inv1))) === 200 && (await depositOf(one.token)).status === "refunded" && cents(await received(b1.id)) === 0n);
loginAs(B);
check("refund: another company cannot touch it", !(await dep.requestRefundAction({ depositId: d.id, amountMinor: "100", reason: "steal it" })).ok);
loginAs(A);

// ── dollars, deposit, virtual account ────────────────────────────────────────
await sql`insert into org_booking_payments (organization_id, charge_mode, deposit_percent, usd_to_idr) values (${A.orgId}, 'deposit', 30, 16251.5)`;
const usd = await book(vUsd, "2027-05-01", "2027-05-04");
view = (await pay.getStayPayment(usd.token))!;
check("deposit: 30% now, the rest later, sum is the total", BigInt(view.dueNowMinor) + BigInt(view.laterMinor) === BigInt(view.totalMinor) && BigInt(view.dueNowMinor) === (BigInt(view.totalMinor) * 30n + 99n) / 100n, JSON.stringify(view));
check("dollars: charged in rupiah by the company's rate", view.charge?.currency === "IDR" && view.charge.fxRate === "16251.5000" && BigInt(view.charge.amountMinor) >= (BigInt(view.dueNowMinor) * 162515n) / 10n);
await start(usd.token);
await post(fx.paid(lastInvoice().id, { payment_method: "BANK_TRANSFER", payment_channel: "BCA" }));
d = await depositOf(usd.token);
const b2 = await bookingOf(d.booking_id);
check("deposit: booking has the full price and the part received", b2.status === "confirmed" && cents(b2.gross_amount) === BigInt(d.total_minor) && cents(await received(b2.id)) === BigInt(d.amount_minor));
const calls = fx.refunds.length;
const hand = await dep.requestRefundAction({ depositId: d.id, amountMinor: String(d.amount_minor), reason: "Guest is ill" });
check("bank transfer: honest manual refund", hand.ok && hand.status === "by_hand" && fx.refunds.length === calls);
const [r3] = await sql`select id from payment_refunds where deposit_id = ${d.id}`;
check("manual refund needs proof", !(await dep.refundSentByHandAction({ refundId: r3.id, proofNote: "" })).ok && (await depositOf(usd.token)).status === "paid");
check("manual refund closes the payment", (await dep.refundSentByHandAction({ refundId: r3.id, proofNote: "BCA transfer 881" })).ok && (await depositOf(usd.token)).status === "refunded" && cents(await received(b2.id)) === 0n);

// ── money that comes at the wrong moment ─────────────────────────────────────
const late = await book(vIdr, "2027-06-01", "2027-06-03");
await start(late.token);
const lateInv = lastInvoice().id;
await sql`update direct_booking_holds set expires_at = now() - interval '1 minute' where id = (select hold_id from direct_booking_deposits where id = ${(await depositOf(late.token)).id})`;
await runDirectBookingExpiry();
check("late: the hold ran out", (await depositOf(late.token)).hold_status === "expired" && (await pay.getStayPayment(late.token))?.state === "expired");
await post({ ...fx.paid(lateInv), status: "EXPIRED" });
await post(fx.paid(lateInv));
check("late: the nights were free, the booking is made", (await bookingOf((await depositOf(late.token)).booking_id))?.status === "confirmed");

const lost2 = await book(vIdr, "2027-07-01", "2027-07-03");
await start(lost2.token);
const lostInv = lastInvoice().id;
await sql`update direct_booking_holds set expires_at = now() - interval '1 minute' where id = (select hold_id from direct_booking_deposits where id = ${(await depositOf(lost2.token)).id})`;
await runDirectBookingExpiry();
await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount) values (${A.orgId}, ${vIdr}, ${"TAKEN" + tag}, 'confirmed', '2027-07-02', '2027-07-05', 3, 'IDR', 1)`;
await post(fx.paid(lostInv));
d = await depositOf(lost2.token);
check("taken: no double booking, a person is called", d.status === "paid" && d.attention === "dates_taken" && !d.booking_id && (await pay.paymentsNeedingPerson(A.orgId)) === 1);
check("taken: the guest is not told 'confirmed'", (await pay.getStayPayment(lost2.token))?.state === "paid_needs_person");
await dep.requestRefundAction({ depositId: d.id, amountMinor: String(d.amount_minor), reason: "Dates taken" });
await post(fx.refundEvent(fx.refunds.at(-1)!.reference_id));
check("taken: returned, nobody is waiting", (await depositOf(lost2.token)).status === "refunded" && (await pay.paymentsNeedingPerson(A.orgId)) === 0);

const cancel = await book(vIdr, "2027-08-01", "2027-08-03");
await start(cancel.token);
const cancelInv = lastInvoice().id;
await pub.handleCancelHold(cancel.token);
check("cancelled by the guest: the page is closed too", fx.invoices.get(cancelInv)!.status === "EXPIRED");
await post(fx.paid(cancelInv));
check("cancelled, paid anyway: a person is called", (await depositOf(cancel.token)).attention === "not_bookable");

const twice = await book(vIdr, "2027-09-01", "2027-09-03");
await start(twice.token);
const twiceInv = lastInvoice().id;
fx.down = true;
const { fd } = await import("./_harness/world.mts");
await dep.markDepositManuallyPaidAction(null, fd({ id: (await depositOf(twice.token)).id }));
fx.down = false;
await convertRequestToBooking({ organizationId: A.orgId, requestId: (await depositOf(twice.token)).request_id, finalStatus: "confirmed", actorUserId: A.userId });
await post(fx.paid(twiceInv));
d = await depositOf(twice.token);
const [extra] = await sql`select id from payment_intents where linked_deposit_id = ${d.id} and lifecycle_state = 'succeeded'`;
check("paid twice: seen", d.attention === "paid_twice" && !!extra);
await dep.requestRefundAction({ depositId: d.id, amountMinor: "1", reason: "Second payment", extraIntentId: extra.id });
await post(fx.refundEvent(fx.refunds.at(-1)!.reference_id));
d = await depositOf(twice.token);
check("paid twice: the second is returned whole, the stay stays paid", d.status === "manually_marked_paid" && d.attention === null && BigInt(Math.round(fx.refunds.at(-1)!.amount * 100)) === BigInt(d.charge_amount_minor));

// ── the provider is down, the settlement breaks ──────────────────────────────
const down = await book(vIdr, "2027-10-01", "2027-10-03");
fx.down = true;
const failed = await start(down.token);
check("provider down: honest, the dates stay held", !failed.ok && (await depositOf(down.token)).hold_status === "active");
fx.down = false;
check("provider back: the same guest can pay", (await start(down.token)).ok);
await sql.unsafe(`create or replace function t_break() returns trigger language plpgsql as $$ begin raise exception 'broken'; end $$; create trigger t_break before insert on bookings for each row execute function t_break()`);
check("our failure after payment: the provider is asked to repeat", (await post(fx.paid(lastInvoice().id))) === 500);
await sql.unsafe(`drop trigger t_break on bookings`);
check("the repeat finishes the booking", (await post(fx.paid(lastInvoice().id))) === 200 && (await bookingOf((await depositOf(down.token)).booking_id))?.status === "confirmed");
fx.refuseRefund = "REFUND_NOT_SUPPORTED";
d = await depositOf(down.token);
const refused = await dep.requestRefundAction({ depositId: d.id, amountMinor: "100000", reason: "Discount" });
check("the provider refuses a refund: it becomes manual", refused.ok && refused.status === "by_hand");
await done();
