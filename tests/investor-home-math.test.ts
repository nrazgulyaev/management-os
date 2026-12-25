import { test } from "node:test";
import assert from "node:assert/strict";
import {
  capitalSplit,
  costBar,
  lastChangePct,
  splitPayouts,
  usdShort,
} from "../src/features/investor-portal/investor-home-math";

test("usdShort formats compact USD incl. negatives", () => {
  assert.equal(usdShort(0n), "$0");
  assert.equal(usdShort(80_000n), "$800");
  assert.equal(usdShort(45_000_000n), "$450K");
  assert.equal(usdShort(125_000_000n), "$1.25M");
  assert.equal(usdShort(-5_000_000n), "−$50K");
});

test("capitalSplit: pct + undrawn, clamps and zero-commit safe", () => {
  assert.deepEqual(capitalSplit(1000n, 250n), { drawnPct: 25, undrawn: 750n });
  assert.deepEqual(capitalSplit(1000n, 1200n), { drawnPct: 100, undrawn: 0n });
  assert.deepEqual(capitalSplit(0n, 10n), { drawnPct: 0, undrawn: 0n });
});

test("costBar: within budget", () => {
  const b = costBar({ budgeted: 1000n, actual: 400n, committed: 100n });
  assert.equal(b.actualPct, 40);
  assert.equal(b.committedPct, 10);
  assert.equal(b.usedPct, 50);
  assert.equal(b.overBudget, false);
  assert.equal(b.remaining, 500n);
});

test("costBar: overrun rescales to the used total", () => {
  const b = costBar({ budgeted: 1000n, actual: 1000n, committed: 250n });
  assert.equal(b.actualPct, 80);
  assert.equal(b.committedPct, 20);
  assert.equal(b.usedPct, 125);
  assert.equal(b.overBudget, true);
  assert.equal(b.remaining, -250n);
});

test("costBar: no budget yet but spend exists", () => {
  const b = costBar({ budgeted: 0n, actual: 300n, committed: 0n });
  assert.equal(b.actualPct, 100);
  assert.equal(b.usedPct, 0);
  assert.equal(b.overBudget, false);
  assert.equal(costBar({ budgeted: 0n, actual: 0n, committed: 0n }).actualPct, 0);
});

test("lastChangePct compares the last two values only", () => {
  assert.equal(lastChangePct([]), null);
  assert.equal(lastChangePct([100n]), null);
  assert.equal(lastChangePct([0n, 100n]), null);
  assert.equal(lastChangePct([50n, 200n, 210n]), 5);
  assert.equal(lastChangePct([200n, 150n]), -25);
});

test("splitPayouts: announced money is never counted as received", () => {
  const d = (status: string, effectiveDate: string, shareUsdMinor: bigint) => ({ status, effectiveDate, shareUsdMinor });
  const r = splitPayouts(
    [
      d("declared", "2027-06-01", 900n),
      d("executing", "2026-12-30", 50n),
      d("completed", "2026-10-15", 390n),
      d("completed", "2025-10-15", 70n),
      d("cancelled", "2026-01-15", 10n),
    ],
    2026,
  );
  assert.equal(r.receivedThisYear, 390n);
  assert.equal(r.received.length, 2);
  assert.deepEqual(r.upcoming.map((x) => x.shareUsdMinor), [50n, 900n]);
});
