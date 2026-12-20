import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DUNNING_REMINDER_DAYS,
  DUNNING_SUSPEND_DAY,
  canCancelFromStripeDeletion,
  canTransition,
  decidePaymentFailed,
  decidePaymentSucceeded,
  decideSubscriptionStatusSync,
  dueReminderDays,
  dunningDay,
  dunningMessage,
  shouldSuspendForDunning,
} from "../src/lib/billing/lifecycle-pure";
import { parseStripeInvoice } from "../src/lib/billing/stripe-subscription-bridge-pure";

const D = (s: string) => new Date(s);
const T0 = D("2026-12-01T10:00:00Z");
const plusDays = (n: number) => new Date(T0.getTime() + n * 86_400_000);

test("constants: reminders 0/3/7, suspend day 10 (after last reminder)", () => {
  assert.deepEqual([...DUNNING_REMINDER_DAYS], [0, 3, 7]);
  assert.equal(DUNNING_SUSPEND_DAY, 10);
  assert.ok(DUNNING_SUSPEND_DAY > Math.max(...DUNNING_REMINDER_DAYS));
});

test("payment_failed: active/trial -> grace with deadline = since + N days", () => {
  for (const from of ["active", "trial"] as const) {
    const d = decidePaymentFailed(from, false, T0);
    assert.equal(d.action, "enter_grace");
    if (d.action === "enter_grace") {
      assert.equal(d.pastDueSince.getTime(), T0.getTime());
      assert.equal(d.graceEndsAt.getTime(), plusDays(DUNNING_SUSPEND_DAY).getTime());
    }
    assert.ok(canTransition(from, "grace"));
  }
});

test("payment_failed: comp ignored; already-grace keeps original since; others ignored", () => {
  assert.deepEqual(decidePaymentFailed("active", true, T0), { action: "ignore", reason: "comp" });
  assert.deepEqual(decidePaymentFailed("grace", false, T0), { action: "stay_past_due" });
  for (const from of ["suspended", "cancelling", "cancelled", "archived", "purged"] as const) {
    assert.equal(decidePaymentFailed(from, false, T0).action, "ignore");
  }
});

test("payment_succeeded: grace -> active (left_grace), suspended -> active (reactivated)", () => {
  assert.deepEqual(decidePaymentSucceeded("grace"), { action: "recover", to: "active", eventType: "left_grace" });
  assert.deepEqual(decidePaymentSucceeded("suspended"), { action: "recover", to: "active", eventType: "reactivated" });
  assert.ok(canTransition("grace", "active"));
  assert.ok(canTransition("suspended", "active"));
  for (const from of ["active", "trial", "cancelling", "cancelled"] as const) {
    assert.equal(decidePaymentSucceeded(from).action, "renewed_only");
  }
});

test("subscription.updated status sync", () => {
  assert.equal(decideSubscriptionStatusSync("active", "past_due", false, T0), "enter_grace");
  assert.equal(decideSubscriptionStatusSync("trial", "unpaid", false, T0), "enter_grace");
  assert.equal(decideSubscriptionStatusSync("grace", "active", false, T0), "recover");
  assert.equal(decideSubscriptionStatusSync("active", "past_due", true, T0), "none"); // comp
  assert.equal(decideSubscriptionStatusSync("grace", "past_due", false, T0), "none");
  assert.equal(decideSubscriptionStatusSync("active", "active", false, T0), "none");
  assert.equal(decideSubscriptionStatusSync("active", undefined, false, T0), "none");
  assert.equal(decideSubscriptionStatusSync("suspended", "active", false, T0), "none");
});

test("subscription.deleted allowed from active/trial/grace only", () => {
  assert.ok(canCancelFromStripeDeletion("active"));
  assert.ok(canCancelFromStripeDeletion("trial"));
  assert.ok(canCancelFromStripeDeletion("grace"));
  assert.ok(!canCancelFromStripeDeletion("suspended"));
  assert.ok(!canCancelFromStripeDeletion("cancelled"));
});

test("dunningDay + due reminder stages (fake clock)", () => {
  assert.equal(dunningDay(T0, T0), 0);
  assert.equal(dunningDay(T0, plusDays(2.9)), 2);
  assert.equal(dunningDay(T0, D("2026-11-01")), 0); // never negative
  assert.deepEqual(dueReminderDays(T0, T0, []), [0]);
  assert.deepEqual(dueReminderDays(T0, plusDays(2), [0]), []);
  assert.deepEqual(dueReminderDays(T0, plusDays(3), [0]), [3]);
  assert.deepEqual(dueReminderDays(T0, plusDays(7), [0, 3]), [7]);
  assert.deepEqual(dueReminderDays(T0, plusDays(9), [0, 3, 7]), []);
  // cron was down: missed stages are caught up once, oldest first
  assert.deepEqual(dueReminderDays(T0, plusDays(8), []), [0, 3, 7]);
  // idempotent: nothing left once all sent
  assert.deepEqual(dueReminderDays(T0, plusDays(30), [0, 3, 7]), []);
});

test("suspension decision: only grace + past_due_since + not comp + day >= N", () => {
  assert.equal(shouldSuspendForDunning("grace", false, T0, plusDays(9)), false);
  assert.equal(shouldSuspendForDunning("grace", false, T0, plusDays(10)), true);
  assert.equal(shouldSuspendForDunning("grace", true, T0, plusDays(99)), false); // comp
  assert.equal(shouldSuspendForDunning("grace", false, null, plusDays(99)), false); // not a failed-payment grace
  assert.equal(shouldSuspendForDunning("active", false, T0, plusDays(99)), false);
  assert.equal(shouldSuspendForDunning("suspended", false, T0, plusDays(99)), false);
  assert.ok(canTransition("grace", "suspended"));
});

test("dunning copy is honest about the deadline and escalates", () => {
  const m0 = dunningMessage(0, "Acme", T0);
  assert.match(m0.title, /Payment failed/);
  assert.match(m0.body, /2026-12-11/);
  assert.equal(dunningMessage(3, "Acme", T0).priority, "high");
  assert.equal(dunningMessage(7, "Acme", T0).priority, "urgent");
  assert.match(dunningMessage(DUNNING_SUSPEND_DAY, "Acme", T0).title, /suspended/i);
});

test("parseStripeInvoice maps a Stripe invoice payload", () => {
  const inv = parseStripeInvoice({
    id: "in_1",
    number: "ABC-0001",
    status: "paid",
    currency: "USD",
    amount_due: 4900,
    amount_paid: 4900,
    attempt_count: 2,
    hosted_invoice_url: "https://invoice.stripe.com/i/1",
    invoice_pdf: "https://pay.stripe.com/1.pdf",
    created: 1_790_000_000,
    status_transitions: { paid_at: 1_790_000_100 },
    lines: { data: [{ period: { start: 1_790_000_000, end: 1_792_592_000 } }] },
  });
  assert.ok(inv);
  assert.equal(inv.stripeInvoiceId, "in_1");
  assert.equal(inv.currency, "usd");
  assert.equal(inv.amountPaidMinor, 4900n);
  assert.equal(inv.attemptCount, 2);
  assert.equal(inv.periodEnd?.getTime(), 1_792_592_000_000);
  assert.equal(inv.paidAt?.getTime(), 1_790_000_100_000);
  assert.equal(parseStripeInvoice({ number: "x" }), null);
  const bare = parseStripeInvoice({ id: "in_2" });
  assert.equal(bare?.status, "open");
  assert.equal(bare?.amountDueMinor, 0n);
});
