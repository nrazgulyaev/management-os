// What staff see and do with the money of a direct booking. Stand-in payment provider, local DB.
import { sql, tag, check, done, makeOrg, loginAs, fd } from "./_harness/world.mts";
import { FakeXendit } from "./_harness/fake-xendit.mts";

const fx = new FakeXendit();
fx.install();
const { sealCredentials } = await import("../../src/lib/secure-connection-credentials");
const pub = await import("../../src/features/direct-booking/public-api");
const pay = await import("../../src/features/direct-booking/stay-payments");
const dep = await import("../../src/features/direct-booking/deposit-actions");
const { getStayMoney } = await import("../../src/features/direct-booking/stay-money");
const { getDepositMetrics, listDirectBookingDeposits } = await import("../../src/features/direct-booking/deposits");
const { loadAttentionInbox } = await import("../../src/features/attention/attention-store");
const hook = await import("../../src/app/api/webhooks/xendit/route");
const { NextRequest } = await import("next/server");

const A = await makeOrg("REF", "management");
const B = await makeOrg("REFB", "management");
const cleaner = await makeOrg("REFC", "management", ["housekeeper"]);
await sql`update app_users set organization_id = ${A.orgId} where id = ${cleaner.userId}`;
await sql`insert into booking_channels (key, name, type) values ('direct', 'Direct', 'direct') on conflict do nothing`;
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"rp" + tag}, 'P', 'Bali') returning id`;
const [v] = await sql`insert into villas (project_id, slug, unit_code, name, asset_type_id) values (${p.id}, ${"rv" + tag}, ${"R" + tag}, 'Sea villa', (select id from asset_types limit 1)) returning id`;
await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${A.orgId}, ${"RR" + tag}, 'R', 'villa', ${v.id}, 150000000, 'IDR', 'active')`;
await sql`insert into payment_processor_connections (organization_id, provider, external_account_id, mode, status, credentials) values (${A.orgId}, 'xendit', ${"x" + tag}, 'test', 'active', ${JSON.stringify(sealCredentials({ provider: "xendit", secretKey: fx.key, callbackToken: fx.token, mode: "test" }))}::text::jsonb)`;
await sql`insert into org_work_tools (organization_id, online_payments) values (${A.orgId}, true)`;

let n = 0;
async function paid(from: string, to: string, method: Record<string, string> = {}, before?: () => Promise<unknown>) {
  const h = await pub.handleCreateHold({ input: { villaId: v.id, checkIn: from, checkOut: to, guestCount: 2 }, ip: `10.1.0.${++n}`, userAgent: "t" });
  const token = String(h.body.holdToken);
  await pub.handleSubmitHold({ token, input: { guestFirstName: "Ann", guestEmail: `r${n}@example.test`, guestCount: 2, termsAccepted: true } });
  await pay.startStayPayment({ token, returnUrl: "https://app.example.test/back" });
  const inv = [...fx.invoices.values()].at(-1)!;
  await before?.();
  await post(fx.paid(inv.id, method));
  const { hashHoldToken } = await import("../../src/features/direct-booking/token");
  const [d] = await sql`select d.id, d.request_id from direct_booking_holds h join direct_booking_deposits d on d.hold_id = h.id where h.hold_token_hash = ${hashHoldToken(token)}`;
  return d.id as string;
}
const post = async (payload: unknown) => (await hook.POST(new NextRequest("http://x/api/webhooks/xendit", { method: "POST", body: JSON.stringify(payload), headers: { "x-callback-token": fx.token } }))).status;

loginAs(A);
const card = await paid("2027-04-01", "2027-04-04", { payment_method: "CREDIT_CARD", payment_channel: "VISA" });
let m = (await getStayMoney(A.orgId, { depositId: card }))!;
check("card: paid online, the provider can return it", m.state.label === "Paid online" && m.providerReturns && m.remainingMinor === m.amountMinor, JSON.stringify([m.state, m.method]));
check("booking page finds the same payment", (await getStayMoney(A.orgId, { bookingId: m.bookingId! }))?.depositId === card);
check("another company sees nothing", (await getStayMoney(B.orgId, { depositId: card })) === null && (await getStayMoney(B.orgId, { bookingId: m.bookingId! })) === null);

const whole = m.amountMinor;
await dep.requestRefundAction({ depositId: card, amountMinor: "100000000", reason: "One night less" });
m = (await getStayMoney(A.orgId, { depositId: card }))!;
check("on its way: not returned yet, no longer offered", m.refunds[0].status === "processing" && m.remainingMinor === whole - 100000000n && m.state.label === "Paid online");
await post(fx.refundEvent(fx.refunds.at(-1)!.reference_id));
m = (await getStayMoney(A.orgId, { depositId: card }))!;
check("confirmed: partly returned", m.state.label === "Paid, partly returned" && m.refunds[0].status === "succeeded");
const metrics = await getDepositMetrics(A.orgId);
check("collected is net of returns", metrics.totalCollectedMinor === whole - 100000000n && metrics.currency === "IDR" && metrics.paid === 1, String(metrics.totalCollectedMinor));
const [row] = await listDirectBookingDeposits({ organizationId: A.orgId });
check("list shows what was returned", row.returnedMinor === 100000000n);

const bank = await paid("2027-05-01", "2027-05-03", { payment_method: "BANK_TRANSFER", payment_channel: "BCA" });
m = (await getStayMoney(A.orgId, { depositId: bank }))!;
check("bank transfer: a person sends it", !m.providerReturns && m.method === "bank transfer · bca");

const taken = await paid("2027-07-01", "2027-07-03", {}, () =>
  sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount) values (${A.orgId}, ${v.id}, ${"T" + tag}, 'confirmed', '2027-07-01', '2027-07-03', 2, 'IDR', 1)`.then(async () => {
    await sql`update direct_booking_holds set status = 'expired', expires_at = now() - interval '1 minute' where organization_id = ${A.orgId} and check_in = '2027-07-01'`;
  }));
m = (await getStayMoney(A.orgId, { depositId: taken }))!;
check("taken dates: needs a person, no booking", m.attention === "dates_taken" && m.state.label === "Needs a person" && !m.bookingId, JSON.stringify([m.attention, m.bookingId]));
const seen = await loadAttentionInbox(A.orgId, A.userId, { payments: true });
const notSeen = await loadAttentionInbox(A.orgId, A.userId);
check("attention list: only for roles that may see payments", seen.visible.some((i) => i.entityId === taken) && !notSeen.visible.some((i) => i.kind === "payment_needs_person"));
check("attention list: another company has none", !(await loadAttentionInbox(B.orgId, B.userId, { payments: true })).visible.some((i) => i.kind === "payment_needs_person"));

const twice = await paid("2027-09-01", "2027-09-03", {}, async () => {
  fx.down = true;
  const [d] = await sql`select id from direct_booking_deposits where organization_id = ${A.orgId} order by created_at desc limit 1`;
  await dep.markDepositManuallyPaidAction(null, fd({ id: d.id }));
  fx.down = false;
});
m = (await getStayMoney(A.orgId, { depositId: twice }))!;
check("paid twice: the second payment is offered for return", m.attention === "paid_twice" && !!m.extra, JSON.stringify([m.attention, m.extra?.intentId]));
await dep.requestRefundAction({ depositId: twice, amountMinor: "1", reason: "Second payment", extraIntentId: m.extra!.intentId });
m = (await getStayMoney(A.orgId, { depositId: twice }))!;
check("asked once: not offered again, the stay's money untouched", !m.extra && m.refunds[0].second && m.remainingMinor === m.amountMinor);

loginAs(cleaner);
const denied = await dep.requestRefundAction({ depositId: card, amountMinor: "100", reason: "nope" }).then((r) => !r.ok, () => true);
check("a cleaner cannot return money", denied);
await done();
