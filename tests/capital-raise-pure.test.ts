import test from "node:test";
import assert from "node:assert/strict";
import {
  computeCapacity,
  computeFundingGap,
  fmtUsdMinor,
  parseUsdToMinor,
  pipelineTotals,
  weightedMinor,
} from "../src/lib/development/capital-raise/capital-raise-pure";

test("parseUsdToMinor", () => {
  assert.equal(parseUsdToMinor("1,250,000"), 125_000_000n);
  assert.equal(parseUsdToMinor("$10.5"), 1050n);
  assert.equal(parseUsdToMinor("0.07"), 7n);
  assert.equal(parseUsdToMinor("1.234"), null);
  assert.equal(parseUsdToMinor("-5"), null);
  assert.equal(parseUsdToMinor("abc"), null);
});

test("weightedMinor exact + rounding", () => {
  assert.equal(weightedMinor(100_000_000n, 50), 50_000_000n);
  assert.equal(weightedMinor(1n, 50), 1n); // half-up
  assert.equal(weightedMinor(999n, 0), 0n);
  assert.equal(weightedMinor(12345678901234567n, 100), 12345678901234567n);
});

test("pipeline excludes declined and converted", () => {
  const t = pipelineTotals([
    { amountMinor: 100_000n, probabilityPct: 50, stage: "soft_circled", converted: false },
    { amountMinor: 200_000n, probabilityPct: 10, stage: "contacted", converted: false },
    { amountMinor: 900_000n, probabilityPct: 90, stage: "declined", converted: false },
    { amountMinor: 700_000n, probabilityPct: 90, stage: "committed", converted: true },
  ]);
  assert.equal(t.unweightedMinor, 300_000n);
  assert.equal(t.weightedMinor, 70_000n);
  assert.equal(t.count, 2);
});

test("capacity", () => {
  const p = { unweightedMinor: 300n, weightedMinor: 100n, count: 2 };
  assert.deepEqual(computeCapacity({ targetMinor: 1000n, committedMinor: 400n, pipeline: p }), {
    uncommittedMinor: 600n,
    uncoveredWeightedMinor: 500n,
    uncoveredUnweightedMinor: 300n,
  });
  assert.equal(computeCapacity({ targetMinor: null, committedMinor: 1n, pipeline: p }).uncommittedMinor, null);
});

test("funding gap stack", () => {
  const g = computeFundingGap({ needMinor: 1000n, receivedMinor: 200n, committedMinor: 500n, expectedMinor: 100n });
  assert.equal(g.committedUncalledMinor, 300n);
  assert.equal(g.gapMinor, 400n);
  assert.equal(g.surplusMinor, 0n);
  assert.equal(g.coveragePct, 60);
});
test("funding gap surplus + received > committed + no need", () => {
  const g = computeFundingGap({ needMinor: 100n, receivedMinor: 150n, committedMinor: 120n, expectedMinor: 10n });
  assert.equal(g.committedUncalledMinor, 0n);
  assert.equal(g.gapMinor, 0n);
  assert.equal(g.surplusMinor, 60n);
  const n = computeFundingGap({ needMinor: null, receivedMinor: 1n, committedMinor: 2n, expectedMinor: 3n });
  assert.equal(n.gapMinor, null);
});

test("fmtUsdMinor", () => {
  assert.equal(fmtUsdMinor(123456789n), "$1,234,567.89");
  assert.equal(fmtUsdMinor(100000n), "$1,000");
  assert.equal(fmtUsdMinor(null), "—");
});
