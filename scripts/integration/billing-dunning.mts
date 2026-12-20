// SaaS subscription dunning + billing history on a THROWAWAY local Postgres
// (after drizzle/0223_billing_dunning.sql is applied): Stripe webhook
// idempotency (same event twice), payment_failed -> past due -> reminders
// day 0/3/7 -> suspension day 10 on a fake clock, paid recovers (and a new
// failure starts a fresh episode), comp orgs exempt, org scoping.
// Run: see scripts/integration/dev-feasibility.mts header (use DB t_w7c).
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const { applyStripeWebhook } = await import("../../src/lib/billing/stripe-subscription-bridge.ts");
const { runDunning } = await import("../../src/features/billing/dunning.ts");
const { getBillingOverview } = await import("../../src/features/billing/billing-overview.ts");
const { getOrgPastDue } = await import("../../src/features/billing/past-due.ts");
const { runSubscriptionAdvanceLifecycle } = await import(
  "../../src/lib/development/server/cron/subscription-advance-lifecycle-job.ts"
);

const A = await makeOrg("DunA", "management");
const B = await makeOrg("DunB", "management");
const C = await makeOrg("DunC", "management"); // comp
const DAY = 86_400_000;

const seedSub = async (orgId: string, stripeSub: string, o: { comp?: boolean } = {}) =>
  (
    await sql`insert into org_subscriptions (organization_id, plan_code, status, stripe_subscription_id, stripe_customer_id, is_internal_comp, current_period_ends_at)
              values (${orgId}, 'pro', 'active', ${stripeSub}, ${"cus_" + stripeSub}, ${o.comp ?? false}, now() + interval '20 days') returning id`
  )[0].id as string;

const subA = await seedSub(A.orgId, "sub_A" + A.orgId.slice(0, 6));
const subB = await seedSub(B.orgId, "sub_B" + B.orgId.slice(0, 6));
const subC = await seedSub(C.orgId, "sub_C" + C.orgId.slice(0, 6), { comp: true });
const stripeA = "sub_A" + A.orgId.slice(0, 6);
const stripeC = "sub_C" + C.orgId.slice(0, 6);

const ev = (type: string, object: Record<string, unknown>, id = "evt_" + randomUUID()) => ({
  id,
  type,
  data: { object },
});
const invObj = (stripeSub: string, o: Record<string, unknown> = {}) => ({
  id: "in_" + stripeSub,
  subscription: stripeSub,
  number: "INV-" + stripeSub.slice(-4),
  status: "open",
  currency: "usd",
  amount_due: 4900,
  amount_paid: 0,
  attempt_count: 1,
  created: Math.floor(Date.now() / 1000),
  hosted_invoice_url: "https://invoice.stripe.com/i/test",
  ...o,
});
const st = async (id: string) =>
  (await sql`select status, past_due_since, grace_period_ends_at, suspended_at from org_subscriptions where id = ${id}`)[0];

// ---- 1. payment_failed -> grace + past_due_since; idempotent on event id ----
const fail1 = ev("invoice.payment_failed", invObj(stripeA));
const r1 = await applyStripeWebhook(fail1);
check("payment_failed applied", r1.ok === true && r1.ok && r1.appliedTransitions === 1);
let s = await st(subA);
check("status grace + past_due_since set", s.status === "grace" && s.past_due_since !== null);
const since = new Date(s.past_due_since as string);
check("grace deadline = since + 10d", Math.abs(new Date(s.grace_period_ends_at as string).getTime() - (since.getTime() + 10 * DAY)) < 1000);
const r1b = await applyStripeWebhook(fail1); // SAME event id twice
check("replayed event skipped", r1b.ok === true && r1b.ok && r1b.appliedTransitions === 0 && r1b.events === 0);
check("exactly one payment_failed lifecycle event", (await sql`select count(*)::int n from subscription_lifecycle_events where subscription_id = ${subA} and event_type = 'payment_failed'`)[0].n === 1);
check("one invoice row", (await sql`select count(*)::int n from billing_invoices where organization_id = ${A.orgId}`)[0].n === 1);

// second failure (retry, new event id) keeps the original episode start
await applyStripeWebhook(ev("invoice.payment_failed", invObj(stripeA, { attempt_count: 2 })));
s = await st(subA);
check("retry failure keeps original past_due_since", new Date(s.past_due_since as string).getTime() === since.getTime());
const invRow = (await sql`select attempt_count, amount_due_minor from billing_invoices where organization_id = ${A.orgId}`)[0];
check("invoice row updated, not duplicated", Number(invRow.attempt_count) === 2 && (await sql`select count(*)::int n from billing_invoices where organization_id = ${A.orgId}`)[0].n === 1);

// ---- 2. comp org never enters grace ----
await applyStripeWebhook(ev("invoice.payment_failed", invObj(stripeC)));
check("comp org untouched by payment_failed", (await st(subC)).status === "active");

// ---- 3. dunning timeline on a fake clock ----
const notifCount = async (orgId: string) =>
  (await sql`select count(*)::int n from notification_queue where organization_id = ${orgId} and template_key = 'billing_dunning'`)[0].n as number;
const stageRows = async () =>
  (await sql`select stage_day from billing_dunning_reminders where subscription_id = ${subA} order by stage_day`).map((r) => r.stage_day as number);

let m = await runDunning([A.orgId, B.orgId, C.orgId], since);
check("day 0: one reminder stage", m.reminders === 1 && m.suspended === 0, JSON.stringify(m));
check("day 0: admin got in-app notification", (await notifCount(A.orgId)) === 1);
check("day 0: email honest (dry-run, not 'sent')", m.emailsSent === 0 && m.emailsDryRun === 1, JSON.stringify(m));
check("reminder row records dry_run", (await sql`select email_status from billing_dunning_reminders where subscription_id = ${subA} and stage_day = 0`)[0].email_status === "dry_run");
m = await runDunning([A.orgId], since);
check("day 0 rerun is a no-op (idempotent)", m.reminders === 0 && (await notifCount(A.orgId)) === 1);

m = await runDunning([A.orgId], new Date(since.getTime() + 2 * DAY));
check("day 2: nothing due", m.reminders === 0);
m = await runDunning([A.orgId], new Date(since.getTime() + 3 * DAY));
check("day 3: reminder", m.reminders === 1 && (await notifCount(A.orgId)) === 2);
m = await runDunning([A.orgId], new Date(since.getTime() + 7 * DAY));
check("day 7: final reminder", m.reminders === 1 && JSON.stringify(await stageRows()) === "[0,3,7]");
m = await runDunning([A.orgId], new Date(since.getTime() + 9 * DAY));
check("day 9: still past due, not suspended", m.reminders === 0 && m.suspended === 0 && (await st(subA)).status === "grace");

// org scoping: a run scoped to B must not suspend A even when A is overdue
m = await runDunning([B.orgId], new Date(since.getTime() + 11 * DAY));
check("run scoped to org B leaves org A alone", (await st(subA)).status === "grace" && m.suspended === 0);

m = await runDunning([A.orgId], new Date(since.getTime() + 10 * DAY));
s = await st(subA);
check("day 10: suspended (existing lockout state)", m.suspended === 1 && s.status === "suspended" && s.suspended_at !== null);
check("day 10: suspension notice sent once", JSON.stringify(await stageRows()) === "[0,3,7,10]" && (await notifCount(A.orgId)) === 4);
m = await runDunning([A.orgId], new Date(since.getTime() + 20 * DAY));
check("later reruns do nothing", m.suspended === 0 && m.reminders === 0 && (await notifCount(A.orgId)) === 4);

// org B never got anything
check("org B: no notifications, still active", (await notifCount(B.orgId)) === 0 && (await st(subB)).status === "active");
check("org B: no dunning rows", (await sql`select count(*)::int n from billing_dunning_reminders where organization_id = ${B.orgId}`)[0].n === 0);

// ---- 4. paid recovers suspended -> active; new failure = new episode ----
const paid = ev("invoice.paid", invObj(stripeA, {
  status: "paid", amount_paid: 4900, amount_due: 0,
  status_transitions: { paid_at: Math.floor(Date.now() / 1000) },
  lines: { data: [{ period: { start: Math.floor(Date.now() / 1000), end: Math.floor(Date.now() / 1000) + 30 * 86400 } }] },
}));
const rp = await applyStripeWebhook(paid);
s = await st(subA);
check("paid on suspended -> active, columns cleared", rp.ok && s.status === "active" && s.past_due_since === null && s.grace_period_ends_at === null && s.suspended_at === null);
check("invoice marked paid", (await sql`select status from billing_invoices where organization_id = ${A.orgId}`)[0].status === "paid");
check("period end extended from invoice", new Date((await sql`select current_period_ends_at from org_subscriptions where id = ${subA}`)[0].current_period_ends_at as string).getTime() > Date.now() + 25 * DAY);
check("paid replay is idempotent", (await applyStripeWebhook(paid)).ok === true && (await sql`select count(*)::int n from subscription_lifecycle_events where subscription_id = ${subA} and event_type = 'reactivated'`)[0].n === 1);
// stale out-of-order "failed" for an already-paid invoice must not downgrade the invoice row
await applyStripeWebhook(ev("invoice.payment_failed", invObj(stripeA, { id: "in_other_" + tagId(), attempt_count: 1 })));
function tagId() { return randomUUID().slice(0, 6); }
const s2 = await st(subA);
check("second episode starts fresh (grace again)", s2.status === "grace" && s2.past_due_since !== null);
const since2 = new Date(s2.past_due_since as string);
m = await runDunning([A.orgId], since2);
check("new episode re-sends day-0 reminder", m.reminders === 1 && (await notifCount(A.orgId)) === 5);

// invoice.payment_succeeded alias recovers grace
await applyStripeWebhook(ev("invoice.payment_succeeded", invObj(stripeA, { id: "in_alias", status: "paid", amount_paid: 4900, amount_due: 0 })));
check("invoice.payment_succeeded recovers grace", (await st(subA)).status === "active");

// subscription.updated drives grace/recover too
await applyStripeWebhook(ev("customer.subscription.updated", { id: stripeA, status: "past_due", current_period_end: Math.floor(Date.now() / 1000) + 5 * 86400 }));
check("subscription.updated past_due -> grace", (await st(subA)).status === "grace");
await applyStripeWebhook(ev("customer.subscription.updated", { id: stripeA, status: "active" }));
check("subscription.updated active -> recovers", (await st(subA)).status === "active");
await applyStripeWebhook(ev("customer.subscription.deleted", { id: stripeA }));
check("subscription.deleted -> cancelling", (await st(subA)).status === "cancelling");

// ---- 5. comp exempt from dunning + advance-lifecycle even if forced into grace ----
await sql`update org_subscriptions set status = 'grace', past_due_since = now() - interval '30 days', grace_period_ends_at = now() - interval '20 days' where id = ${subC}`;
m = await runDunning([C.orgId], new Date());
check("comp org skipped by dunning", m.skippedComp === 1 && m.suspended === 0 && m.reminders === 0);
await runSubscriptionAdvanceLifecycle({} as never);
check("comp org not suspended by advance-lifecycle", (await st(subC)).status === "grace");
check("comp org: no past-due banner data", (await getOrgPastDue(C.orgId)) === null);

// ---- 6. read scoping ----
const ovA = await getBillingOverview(A.orgId);
const ovB = await getBillingOverview(B.orgId);
check("billing overview: A sees its invoices, B sees none of A's", ovA.invoices.length >= 2 && ovB.invoices.length === 0 && ovB.sub?.planCode === "pro");

await done();
