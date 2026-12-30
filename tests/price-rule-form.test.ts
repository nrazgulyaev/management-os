import { test } from "node:test";
import assert from "node:assert/strict";
import { majorToMinor, minorToMajor, ruleEffectFields, ruleSetCodeFrom } from "../src/features/dynamic-pricing/rule-form-pure";
import { applyModifierMinor } from "../src/features/dynamic-pricing/quote-pure";
import { createPricingRuleSetSchema, updatePricingRuleSetSchema } from "../src/features/dynamic-pricing/schema";

const ID = "00000000-0000-4000-8000-000000000001";

test("typed money and stored cents go both ways", () => {
  assert.equal(majorToMinor("145.50"), 14550);
  assert.equal(majorToMinor("19.99"), 1999);
  assert.equal(minorToMajor(14550n), "145.5");
  assert.equal(minorToMajor(null), "");
});

test("a typed change gives the price a person expects", () => {
  const after = (effect: string, unit: string, amount: string) => applyModifierMinor(20_000n, ruleEffectFields(effect, unit, amount) as never);
  assert.equal(after("up", "percent", "15"), 23_000n);
  assert.equal(after("down", "percent", "10"), 18_000n);
  assert.equal(after("up", "money", "25"), 22_500n);
  assert.equal(after("down", "money", "25"), 17_500n);
  assert.deepEqual(ruleEffectFields("close", "percent", "10"), { modifierType: "stop_sell" });
});

test("a code made from a name is accepted, in any alphabet", () => {
  for (const name of ["High season", "Высокий сезон"]) {
    const ruleSetCode = ruleSetCodeFrom(name, "k3f9");
    assert.ok(createPricingRuleSetSchema.safeParse({ ruleSetCode, name, scopeType: "global", baseRateMinor: "100" }).success, ruleSetCode);
  }
});

test("an empty price limit is taken away, a missing one is left alone", () => {
  const cleared = updatePricingRuleSetSchema.parse({ id: ID, minRateMinor: "", maxRateMinor: "5000" });
  assert.equal(cleared.minRateMinor, null);
  assert.equal(cleared.maxRateMinor, 5000);
  assert.equal(updatePricingRuleSetSchema.parse({ id: ID, status: "active" }).minRateMinor, undefined);
});
