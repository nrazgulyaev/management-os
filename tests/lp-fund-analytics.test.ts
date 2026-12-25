import { test } from "node:test";
import assert from "node:assert/strict";
import {
  commitmentResidual,
  computeLpFundAnalytics,
  type DatedCashflowMinor,
} from "../src/features/investors/lp-fund-analytics";

const call = (date: string, minor: bigint): DatedCashflowMinor => ({ date, amountMinor: -minor, kind: "call" });
const paid = (date: string, minor: bigint): DatedCashflowMinor => ({ date, amountMinor: minor, kind: "distribution" });

const base = { status: "active", navShareMinor: 1000n, navDate: "2026-09-30", capitalReturnedMinor: 0n };

test("commitmentResidual: a payout after the valuation is not counted twice", () => {
  const r = commitmentResidual({ ...base, cashflows: [call("2026-01-10", 800n), paid("2026-06-01", 50n), paid("2026-10-15", 100n)] });
  assert.deepEqual(r, { valueMinor: 900n, movedSinceMinor: -100n, basis: "valuation" });
});

test("commitmentResidual: a call after the valuation adds to it, one on the day does not", () => {
  const r = commitmentResidual({ ...base, cashflows: [call("2026-09-30", 800n), call("2026-10-01", 200n)] });
  assert.equal(r.valueMinor, 1200n);
});

test("commitmentResidual: never below zero", () => {
  const r = commitmentResidual({ ...base, cashflows: [call("2026-01-10", 800n), paid("2026-10-15", 5000n)] });
  assert.equal(r.valueMinor, 0n);
});

test("commitmentResidual: without a valuation the capital still in is carried at cost", () => {
  const r = commitmentResidual({
    status: "active", navShareMinor: null, navDate: null, capitalReturnedMinor: 300n,
    cashflows: [call("2026-01-10", 800n), paid("2026-06-01", 350n)],
  });
  assert.deepEqual(r, { valueMinor: 500n, movedSinceMinor: 0n, basis: "cost" });
});

test("commitmentResidual: a valuation of zero stays zero, a closed commitment is worth nothing", () => {
  assert.equal(commitmentResidual({ ...base, navShareMinor: 0n, cashflows: [call("2026-01-10", 800n)] }).valueMinor, 0n);
  assert.equal(commitmentResidual({ ...base, status: "closed", cashflows: [call("2026-01-10", 800n)] }).valueMinor, 0n);
});

test("computeLpFundAnalytics: MOIC and IRR count the share, DPI does not", () => {
  const cashflows = [call("2025-01-01", 100_000n), paid("2025-07-01", 10_000n)];
  const without = computeLpFundAnalytics({ cashflows, navAt: "2026-01-01" });
  const withShare = computeLpFundAnalytics({ cashflows, residualNavMinor: 110_000n, navAt: "2026-01-01" });
  assert.equal(without.moic, 0.1);
  assert.equal(withShare.moic, 1.2);
  assert.equal(withShare.dpi, 0.1);
  // -1000 now, +100 at 181 days, +1100 at a year.
  const r = withShare.netIrr!;
  assert.ok(Math.abs(-1000 + 100 / (1 + r) ** (181 / 365) + 1100 / (1 + r)) < 0.01);
  assert.ok(r > 0.2 && r < 0.22);
});

test("computeLpFundAnalytics: a share worth less than paid in gives a negative IRR", () => {
  const a = computeLpFundAnalytics({ cashflows: [call("2025-01-01", 100_000n)], residualNavMinor: 80_000n, navAt: "2026-01-01" });
  assert.equal(a.moic, 0.8);
  assert.ok(Math.abs(a.netIrr! + 0.2) < 1e-6);
});
