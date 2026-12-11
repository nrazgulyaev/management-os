import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GRACE_DAYS,
  deriveBillingAccess,
  paidThroughAfterPayment,
} from "../src/features/billing/access-pure";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const D = (s: string) => new Date(s);
const created = D("2026-01-01T00:00:00Z");
const sub = (o: Partial<Parameters<typeof deriveBillingAccess>[0] & object>) => ({
  status: "active",
  isInternalComp: false,
  trialEndsAt: null,
  currentPeriodEndsAt: null,
  gracePeriodEndsAt: null,
  ...o,
});

test("grace is 7 days", () => assert.equal(GRACE_DAYS, 7));

test("comp is always open, even when suspended", () => {
  const a = deriveBillingAccess(sub({ status: "suspended", isInternalComp: true }), created, D("2030-01-01"));
  assert.equal(a.state, "ok");
});

test("trial: ok → grace for 7 days → locked", () => {
  const s = sub({ status: "trial", trialEndsAt: D("2026-06-26T00:00:00Z") });
  assert.equal(deriveBillingAccess(s, created, D("2026-06-25T00:00:00Z")).state, "ok");
  const g = deriveBillingAccess(s, created, D("2026-06-30T00:00:00Z"));
  assert.equal(g.state, "grace");
  assert.equal(g.lockAt?.toISOString(), "2026-07-03T00:00:00.000Z");
  assert.equal(deriveBillingAccess(s, created, D("2026-07-03T00:00:00Z")).state, "locked");
  assert.equal(deriveBillingAccess(s, created, D("2026-12-11T00:00:00Z")).reason, "trial_expired");
});

test("active paid period windows on currentPeriodEndsAt", () => {
  const s = sub({ currentPeriodEndsAt: D("2027-01-03T00:00:00Z") });
  assert.equal(deriveBillingAccess(s, created, D("2026-12-11")).state, "ok");
  assert.equal(deriveBillingAccess(s, created, D("2027-01-05")).state, "grace");
  assert.equal(deriveBillingAccess(s, created, D("2027-01-11")).state, "locked");
});

test("grace status honours explicit gracePeriodEndsAt", () => {
  const s = sub({ status: "grace", currentPeriodEndsAt: D("2026-12-01"), gracePeriodEndsAt: D("2026-12-20") });
  assert.equal(deriveBillingAccess(s, created, D("2026-12-15")).state, "grace");
  assert.equal(deriveBillingAccess(s, created, D("2026-12-21")).state, "locked");
});

test("suspended / cancelled / archived / purged are locked", () => {
  for (const status of ["suspended", "cancelled", "archived", "purged"]) {
    assert.equal(deriveBillingAccess(sub({ status }), created, D("2026-12-11")).state, "locked", status);
  }
});

test("no subscription: 7 days from company creation, then locked", () => {
  assert.equal(deriveBillingAccess(null, created, D("2026-01-05")).state, "grace");
  assert.equal(deriveBillingAccess(null, created, D("2026-01-09")).state, "locked");
});

test("open-ended trial/active (no end date) stays open", () => {
  assert.equal(deriveBillingAccess(sub({ status: "trial" }), created, D("2030-01-01")).state, "ok");
  assert.equal(deriveBillingAccess(sub({}), created, D("2030-01-01")).state, "ok");
});

test("payment extends from the later of now / current end, month-end clamped", () => {
  const now = D("2026-12-11T00:00:00Z");
  assert.equal(paidThroughAfterPayment(null, 1, now).toISOString(), "2027-01-11T00:00:00.000Z");
  assert.equal(paidThroughAfterPayment(D("2026-06-26T00:00:00Z"), 3, now).toISOString(), "2027-03-11T00:00:00.000Z");
  assert.equal(paidThroughAfterPayment(D("2027-01-03T00:00:00Z"), 12, now).toISOString(), "2028-01-03T00:00:00.000Z");
  assert.equal(paidThroughAfterPayment(D("2027-01-31T00:00:00Z"), 1, now).toISOString(), "2027-02-28T00:00:00.000Z");
});

test("enforcement wiring: staff apps + portals redirect locked orgs; super admin exempt", () => {
  const src = read("src/features/auth/products-access.ts");
  assert.match(src, /if \(!ctx\.isSuperAdmin\) await enforceBillingAccess\(ctx\.appUser\.organizationId\)/);
  assert.match(src, /if \(orgId\) await enforceBillingAccess\(orgId\)/);
  assert.match(src, /redirect\("\/billing-locked"\)/);
  const mw = read("src/middleware.ts");
  assert.ok((mw.match(/"\/billing-locked"/g) ?? []).length >= 3, "lock page reachable on every subdomain");
});

test("record payment is super-admin only and audit-logged", () => {
  const src = read("src/lib/subscription-os/actions.ts");
  const fn = src.slice(src.indexOf("export async function recordPaymentAction"));
  const body = fn.slice(0, fn.indexOf("\nexport async function", 10));
  assert.match(body, /await requireSuperAdmin\(\)/);
  assert.match(body, /recordLifecycleEvent\(/);
  assert.match(body, /platform\.subscription\.payment_recorded/);
});
