/**
 * Phase 4 #2 — PAY-HARDEN-1: the live Xendit buyer-installment path.
 * Behaviour is proven against a real Postgres by
 * scripts/integration/xendit-webhook.mts (A orphan / B concurrent / C heal /
 * D token / E short / F unknown). These guards keep the shape in place.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const ROUTE = "src/app/api/webhooks/xendit/route.ts";
const CHECKOUT = "src/features/payments/buyer-installment-checkout.ts";

test("checkout records the intent BEFORE calling Xendit", () => {
  const s = read(CHECKOUT);
  const insertAt = s.indexOf(".insert(paymentIntents)");
  const createAt = s.indexOf("provider.createPaymentIntent(");
  assert.ok(insertAt > 0 && createAt > 0, "both calls present");
  assert.ok(insertAt < createAt, "pending intent is inserted before the invoice is created");
  assert.match(s, /externalIntentId: externalRef/);
  assert.match(s, /lifecycleState: "failed", externalStatus: "CREATE_FAILED"/);
});

test("webhook falls back to our external_id (apsi_ prefix only)", () => {
  const s = read(ROUTE);
  assert.match(s, /payload\["external_id"\]/);
  assert.match(s, /externalRef\.startsWith\("apsi_"\)/);
});

test("webhook claims the transition atomically", () => {
  const s = read(ROUTE);
  assert.match(s, /ne\(paymentIntents\.lifecycleState, nextState\)/);
  assert.match(s, /ne\(paymentIntents\.lifecycleState, "succeeded"\)/);
  assert.match(s, /if \(claimed\.length === 0\)/);
  // attempt insert + stats only after the claim
  assert.ok(s.indexOf("if (claimed.length === 0)") < s.indexOf(".insert(paymentAttempts)"));
});

test("a retried PAID callback heals a failed settlement; transient failures return 500", () => {
  const s = read(ROUTE);
  assert.match(s, /intent\.lifecycleState === "succeeded" && intent\.linkedContractMilestoneId/);
  assert.match(s, /settlement_failed/);
  assert.match(s, /PERMANENT_SETTLEMENT_ERRORS/);
});
