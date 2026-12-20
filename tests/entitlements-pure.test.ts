import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideEntitlement,
  limitMessage,
  observationDay,
  parseEntitlementsMode,
  usageLevel,
  usagePercent,
  type EntitlementInput,
} from "../src/lib/billing/entitlements-pure";

const base: EntitlementInput = {
  mode: "enforce",
  isInternalPlan: false,
  isInternalComp: false,
  isPlatformAdmin: false,
  lookupFailed: false,
  hasSubscription: true,
  limitDefined: true,
  limit: 3n,
  current: 3n,
  adding: 1n,
};
const d = (o: Partial<EntitlementInput>) => decideEntitlement({ ...base, ...o });

test("mode parsing defaults to observe", () => {
  assert.equal(parseEntitlementsMode(undefined), "observe");
  assert.equal(parseEntitlementsMode(""), "observe");
  assert.equal(parseEntitlementsMode("garbage"), "observe");
  assert.equal(parseEntitlementsMode(" ENFORCE "), "enforce");
  assert.equal(parseEntitlementsMode("off"), "off");
  assert.equal(parseEntitlementsMode("observe"), "observe");
});

test("enforce blocks at limit, allows below", () => {
  assert.deepEqual(d({}), { decision: "block", reason: "over_limit" });
  assert.equal(d({ current: 2n }).decision, "allow");
  assert.equal(d({ current: 2n }).reason, "within_limit");
});

test("bulk adding counts", () => {
  assert.equal(d({ current: 1n, adding: 2n }).decision, "allow");
  assert.equal(d({ current: 1n, adding: 3n }).decision, "block");
  assert.equal(d({ current: 0n, adding: 0n }).decision, "allow");
});

test("observe never blocks but flags", () => {
  assert.deepEqual(d({ mode: "observe" }), { decision: "observe_block", reason: "over_limit" });
  assert.equal(d({ mode: "observe", current: 0n }).decision, "allow");
});

test("off allows always", () => {
  assert.deepEqual(d({ mode: "off" }), { decision: "allow", reason: "mode_off" });
});

test("exemptions: comp, internal plan, platform admin", () => {
  assert.equal(d({ isInternalComp: true }).reason, "comp_or_internal");
  assert.equal(d({ isInternalPlan: true }).decision, "allow");
  assert.equal(d({ isPlatformAdmin: true }).reason, "platform_admin");
  assert.equal(d({ isPlatformAdmin: true, mode: "observe" }).decision, "allow");
});

test("fail-open on lookup error / missing data", () => {
  assert.deepEqual(d({ lookupFailed: true }), { decision: "allow", reason: "lookup_failed" });
  assert.equal(d({ hasSubscription: false }).reason, "no_subscription");
  assert.equal(d({ limitDefined: false }).reason, "no_limit_defined");
  assert.equal(d({ limit: null }).reason, "unlimited");
});

test("message and usage helpers", () => {
  const m = limitMessage({ code: "limit.villa_count", planName: "Basic", limit: 3n, current: 3n });
  assert.match(m, /Basic plan allows 3 villas/);
  assert.match(m, /\/dashboard\/billing\/upgrade/);
  assert.match(limitMessage({ code: "limit.project_count", planName: "Basic", limit: 1n, current: 1n }), /1 project /);
  assert.equal(usageLevel(1n, 10n), "ok");
  assert.equal(usageLevel(8n, 10n), "warn");
  assert.equal(usageLevel(10n, 10n), "full");
  assert.equal(usageLevel(11n, 10n), "over");
  assert.equal(usageLevel(99n, null), "ok");
  assert.equal(usagePercent(5n, 10n), 50);
  assert.equal(usagePercent(20n, 10n), 100);
  assert.equal(usagePercent(1n, null), null);
  assert.equal(observationDay(new Date("2026-12-20T23:59:59Z")), "2026-12-20");
});
