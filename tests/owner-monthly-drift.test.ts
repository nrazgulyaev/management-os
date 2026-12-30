import assert from "node:assert/strict";
import test from "node:test";
import { monthlyDriftPct } from "../src/features/owners/retention-risk";

const month = (m: string, ...nets: number[]) => nets.map((n) => ({ periodStart: `2026-${m}-01`, netPayoutMinor: BigInt(n) }));

test("two villas with different income do not look like a drop", () => {
  const rows = [...month("11", 50, 100), ...month("10", 50, 100), ...month("09", 50, 100), ...month("08", 50, 100)];
  assert.equal(monthlyDriftPct(rows), 0);
});

test("a real drop of the whole month is seen", () => {
  assert.equal(monthlyDriftPct([...month("11", 30, 60), ...month("10", 60, 60), ...month("09", 60, 60), ...month("08", 60, 60)]), -25);
});

test("fewer than four months say nothing", () => {
  assert.equal(monthlyDriftPct([...month("11", 1, 1), ...month("10", 90, 90)]), 0);
});
