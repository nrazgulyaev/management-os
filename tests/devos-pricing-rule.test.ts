import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  usdMajorToMinorString,
  validatePricingRule,
} from "../src/lib/development/pricing-rule-input";

test("validatePricingRule: fixed price → minor units, no escalation", () => {
  const r = validatePricingRule({ ruleType: "manual", basePriceUsd: "450,000", escalationPercent: "5" });
  assert.ok(r.ok);
  assert.equal(r.value.basePriceUsdMinor, 45_000_000n);
  assert.equal(r.value.escalationPercent, 0);
  assert.equal(r.value.escalationFrequency, null);
  assert.equal(r.value.ceilingPriceUsdMinor, null);
});

test("validatePricingRule: base price must be positive and sane", () => {
  for (const basePriceUsd of ["", "0", "-1", "abc", "450000000"]) {
    assert.equal(validatePricingRule({ ruleType: "manual", basePriceUsd }).ok, false, basePriceUsd);
  }
});

test("validatePricingRule: escalation needs a step and a frequency matching the type", () => {
  assert.equal(validatePricingRule({ ruleType: "time_based", basePriceUsd: 100000 }).ok, false);
  const t = validatePricingRule({
    ruleType: "time_based",
    basePriceUsd: 100000,
    escalationPercent: "1.5",
    escalationFrequency: "per_10_progress_pct", // wrong for time_based → falls back
  });
  assert.ok(t.ok);
  assert.equal(t.value.escalationFrequency, "monthly");
  const p = validatePricingRule({
    ruleType: "progress_based",
    basePriceUsd: 100000,
    escalationPercent: 2,
    escalationFrequency: "per_10_progress_pct",
  });
  assert.ok(p.ok);
  assert.equal(p.value.escalationFrequency, "per_10_progress_pct");
});

test("validatePricingRule: ceiling must be ≥ base; fixed-date start needs a date", () => {
  const base = { ruleType: "time_based", basePriceUsd: 100000, escalationPercent: 1 };
  assert.equal(validatePricingRule({ ...base, ceilingPriceUsd: "90000" }).ok, false);
  const ok = validatePricingRule({ ...base, ceilingPriceUsd: "120000" });
  assert.ok(ok.ok);
  assert.equal(ok.value.ceilingPriceUsdMinor, 12_000_000n);
  assert.equal(validatePricingRule({ ...base, escalationStartTrigger: "fixed_date" }).ok, false);
  const d = validatePricingRule({ ...base, escalationStartTrigger: "fixed_date", escalationStartValue: "2027-01-01" });
  assert.ok(d.ok);
  assert.equal(d.value.escalationStartValue, "2027-01-01");
});

test("usdMajorToMinorString: converts once, rejects non-positive", () => {
  assert.equal(usdMajorToMinorString("5000"), "500000");
  assert.equal(usdMajorToMinorString("5,000.5"), "500050");
  assert.equal(usdMajorToMinorString("0"), null);
  assert.equal(usdMajorToMinorString(""), null);
});

test("reservation form converts the fee on submit, not on blur", () => {
  const src = readFileSync("src/components/development/sales/reservation-modal-form.tsx", "utf8");
  assert.ok(!/onBlur/.test(src), "fee box must not rewrite itself on blur (×100 on every re-focus)");
  assert.match(src, /usdMajorToMinorString\(formData\.get\("reservationFeeUsdMinor"\)\)/);
  assert.match(src, /<form onSubmit=\{handleSubmit\}/);
});

test("pricing rule action: internal + org-scoped + audited", () => {
  const src = readFileSync("src/lib/development/server/pricing-rule-actions.ts", "utf8");
  assert.match(src, /^"use server";/m);
  assert.match(src, /eq\(projects\.organizationId, organizationId\)/);
  assert.match(src, /onConflictDoUpdate/);
  assert.match(src, /recordAuditEvent\(/);
  assert.match(src, /"projects\.write", "finance\.write"/);
  const pricing = readFileSync("src/lib/development/server/pricing.ts", "utf8");
  assert.match(pricing, /eq\(projects\.organizationId, organizationId\)[\s\S]*getPricingRule|getPricingRule[\s\S]*innerJoin\(projects/);
});
