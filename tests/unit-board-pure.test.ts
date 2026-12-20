/**
 * Dev OS unit board + offer link — pure logic: status precedence (a real
 * reservation/contract always beats board controls) and instalment maths
 * (rounding lands on the last row, totals are exact).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  computeInstalments,
  deriveUnitSaleStatus,
  describeTrigger,
  isOfferable,
} from "../src/lib/development/sales/unit-board-pure";

const now = new Date("2026-12-20T00:00:00Z");
const base = { contractStatus: null, reservationStatus: null, reservationExpiresAt: null, releaseStatus: null, holdUntil: null, now };

test("status precedence: contract > reservation > release > hold > available", () => {
  assert.equal(deriveUnitSaleStatus(base), "available");
  assert.equal(deriveUnitSaleStatus({ ...base, contractStatus: "completed" }), "sold");
  assert.equal(deriveUnitSaleStatus({ ...base, contractStatus: "in_payment", releaseStatus: "not_released" }), "under_contract");
  assert.equal(deriveUnitSaleStatus({ ...base, contractStatus: "draft" }), "available");
  assert.equal(deriveUnitSaleStatus({ ...base, reservationStatus: "active", holdUntil: "2027-01-01" }), "reserved");
  assert.equal(deriveUnitSaleStatus({ ...base, releaseStatus: "not_released", holdUntil: "2027-01-01" }), "not_released");
  assert.equal(deriveUnitSaleStatus({ ...base, holdUntil: "2027-01-01" }), "on_hold");
  assert.equal(deriveUnitSaleStatus({ ...base, holdUntil: "2026-12-01" }), "available");
});

test("an expired pending reservation no longer blocks the unit", () => {
  assert.equal(deriveUnitSaleStatus({ ...base, reservationStatus: "pending_payment", reservationExpiresAt: "2026-12-25" }), "reserved");
  assert.equal(deriveUnitSaleStatus({ ...base, reservationStatus: "pending_payment", reservationExpiresAt: "2026-12-19" }), "available");
});

test("only available / on-hold units can get an offer", () => {
  assert.equal(isOfferable("available"), true);
  assert.equal(isOfferable("on_hold"), true);
  for (const s of ["reserved", "under_contract", "sold", "not_released"] as const) assert.equal(isOfferable(s), false);
});

test("instalments add up exactly; rounding goes to the last row", () => {
  const plan = [
    { sequence: 2, name: "Structure", triggerType: "construction_progress_pct", triggerValue: 50, collectionPercent: 33.33 },
    { sequence: 1, name: "Deposit", triggerType: "on_signing", triggerValue: null, collectionPercent: "33.33" },
    { sequence: 3, name: "Handover", triggerType: "on_handover", triggerValue: null, collectionPercent: 33.34 },
  ];
  const r = computeInstalments(35_000_001, plan);
  assert.deepEqual(r.rows.map((x) => x.name), ["Deposit", "Structure", "Handover"]);
  assert.equal(r.totalPercent, 100);
  assert.equal(r.totalMinor, 35_000_001);
  assert.equal(r.rows.reduce((s, x) => s + x.amountMinor, 0), 35_000_001);
  assert.equal(r.rows[1].when, "At 50% construction");
});

test("partial plans total only their percentage", () => {
  const r = computeInstalments(100_000, [{ sequence: 1, name: "Deposit", triggerType: "on_signing", triggerValue: null, collectionPercent: 30 }]);
  assert.equal(r.totalPercent, 30);
  assert.equal(r.totalMinor, 30_000);
});

test("trigger descriptions", () => {
  assert.equal(describeTrigger("days_after_signing", "30"), "30 days after signing");
  assert.equal(describeTrigger("on_handover", null), "On handover");
  assert.equal(describeTrigger("something_new", null), "something new");
});

test("board actions re-check unit ownership and take org from the session", () => {
  const src = readFileSync("src/lib/development/server/sales/unit-board-actions.ts", "utf8");
  assert.match(src, /countOwnedUnits/);
  assert.match(src, /await requireOrgId\(\)/);
  assert.doesNotMatch(src, /organizationId:\s*z\./);
});
