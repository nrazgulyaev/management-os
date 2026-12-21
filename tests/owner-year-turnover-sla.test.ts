import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildAnnualSummary,
  type AnnualPayoutRow,
  type AnnualStatementRow,
} from "../src/features/finance/annual-summary-pure";
import {
  evaluateAll,
  evaluateTurnoverSla,
  localDate,
  localInstant,
  slaDedupeKey,
  type TurnoverSlaInput,
} from "../src/features/operations/turnover-sla-pure";

function stmt(over: Partial<AnnualStatementRow> & { id: string; periodMonth: string }): AnnualStatementRow {
  return {
    ownerId: "o1", villaId: "v1", villaLabel: "V1", currency: "IDR", status: "approved", ownerState: "acknowledged",
    grossRevenueMinor: 1000n, totalFeesMinor: 50n, managementFeeMinor: 200n, totalExpensesMinor: 100n,
    totalTaxesMinor: 10n, totalReservesMinor: 0n, netPayoutMinor: 640n, ...over,
  };
}

test("annual totals equal the sum of monthly statements; reserves release and custom deductions reconcile", () => {
  const rows = [
    stmt({ id: "a", periodMonth: "2026-01-01" }),
    stmt({ id: "b", periodMonth: "2026-02-01", grossRevenueMinor: 2000n, netPayoutMinor: 1200n, totalReservesMinor: -100n }),
    stmt({ id: "c", periodMonth: "2026-02-01", villaId: "v2", villaLabel: "V2", status: "paid" }),
  ];
  const s = buildAnnualSummary(2026, rows, []);
  assert.equal(s.currencies.length, 1);
  const c = s.currencies[0];
  assert.equal(c.totals.grossRevenueMinor, 1000n + 2000n + 1000n);
  assert.equal(c.totals.netToOwnerMinor, rows.reduce((a, r) => a + r.netPayoutMinor, 0n));
  // every month row: gross - all deductions == net
  for (const m of [...c.months, c.totals]) {
    assert.equal(
      m.grossRevenueMinor - m.feesMinor - m.expensesMinor - m.taxesMinor - m.reservesMinor - m.otherDeductionsMinor,
      m.netToOwnerMinor,
    );
  }
  // monthly sums = total
  assert.equal(c.months.reduce((a, m) => a + m.netToOwnerMinor, 0n), c.totals.netToOwnerMinor);
  // villa blocks sum to the all-villa block
  assert.equal(c.villas.reduce((a, v) => a + v.totals.netToOwnerMinor, 0n), c.totals.netToOwnerMinor);
  assert.equal(c.months[1].statementCount, 2);
});

test("excludes draft/issued/voided, superseded, other years; never mixes currencies", () => {
  const rows = [
    stmt({ id: "a", periodMonth: "2026-03-01" }),
    stmt({ id: "d", periodMonth: "2026-03-01", status: "draft" }),
    stmt({ id: "i", periodMonth: "2026-03-01", status: "issued" }),
    stmt({ id: "v", periodMonth: "2026-03-01", status: "voided" }),
    stmt({ id: "s", periodMonth: "2026-03-01", ownerState: "superseded" }),
    stmt({ id: "y", periodMonth: "2025-12-01" }),
    stmt({ id: "u", periodMonth: "2026-04-01", currency: "USD" }),
  ];
  const s = buildAnnualSummary(2026, rows, []);
  assert.deepEqual(s.currencies.map((c) => c.currency), ["IDR", "USD"]);
  assert.equal(s.currencies[0].totals.statementCount, 1);
  assert.equal(s.currencies[1].totals.statementCount, 1);
});

test("payouts paid/open and disputes are tracked per month without changing totals", () => {
  const rows = [
    stmt({ id: "a", periodMonth: "2026-05-01" }),
    stmt({ id: "b", periodMonth: "2026-06-01", ownerState: "disputed" }),
  ];
  const payouts: AnnualPayoutRow[] = [
    { statementId: "a", currency: "IDR", status: "paid", amountMinor: 640n },
    { statementId: "b", currency: "IDR", status: "pending", amountMinor: 640n },
    { statementId: "a", currency: "IDR", status: "failed", amountMinor: 5n },
  ];
  const c = buildAnnualSummary(2026, rows, payouts).currencies[0];
  assert.equal(c.totals.payoutsPaidMinor, 640n);
  assert.equal(c.totals.payoutsOpenMinor, 640n);
  assert.equal(c.totals.heldDisputedMinor, 640n);
  assert.equal(c.totals.disputedCount, 1);
  assert.equal(c.totals.netToOwnerMinor, 1280n);
});

// ---- turnover SLA ----
const policy = { checkoutTime: "11:00", checkinTime: "14:00", minTurnoverMinutes: 180 };
const base: TurnoverSlaInput = {
  turnoverId: "t1", villaId: "v1", villaCode: "V1", turnoverDate: "2026-12-21",
  status: "todo", startedAt: null, sameDayArrival: true,
};
const at = (hhmm: string, date = "2026-12-21") => localInstant(date, hhmm);

test("Makassar clock helpers", () => {
  assert.equal(at("14:00").toISOString(), "2026-12-21T06:00:00.000Z");
  assert.equal(localDate(new Date("2026-12-20T17:00:00Z")), "2026-12-21");
});

test("same-day: nothing before latest start, not_started after, past_checkin at arrival", () => {
  assert.equal(evaluateTurnoverSla(base, policy, at("10:00")), null); // guests still in
  assert.equal(evaluateTurnoverSla(base, policy, at("10:59")), null);
  assert.equal(evaluateTurnoverSla(base, policy, at("11:30"))?.state, "not_started"); // 180 min window: latest start is 11:00
  const ns = evaluateTurnoverSla({ ...base, villaCode: "V1" }, { ...policy, minTurnoverMinutes: 120 }, at("12:30"));
  assert.equal(ns?.state, "not_started");
  const p = evaluateTurnoverSla(base, policy, at("14:05"));
  assert.equal(p?.state, "past_checkin");
  assert.equal(p?.severity, "critical");
  assert.equal(p?.overdueMinutes, 5);
});

test("in-progress / inspection windows; done is never flagged", () => {
  assert.equal(evaluateTurnoverSla({ ...base, status: "in-progress" }, policy, at("12:30")), null);
  assert.equal(evaluateTurnoverSla({ ...base, status: "in-progress" }, policy, at("13:10"))?.state, "at_risk");
  assert.equal(evaluateTurnoverSla({ ...base, status: "inspection" }, policy, at("12:59")), null);
  assert.equal(evaluateTurnoverSla({ ...base, status: "inspection" }, policy, at("13:00"))?.state, "inspection_pending");
  assert.equal(evaluateTurnoverSla({ ...base, status: "done" }, policy, at("15:00")), null);
});

test("no same-day arrival: only evening / stale flags; fingerprint changes with status", () => {
  const nb = { ...base, sameDayArrival: false };
  assert.equal(evaluateTurnoverSla(nb, policy, at("15:00")), null);
  assert.equal(evaluateTurnoverSla(nb, policy, at("20:30"))?.state, "at_risk");
  const stale = evaluateTurnoverSla({ ...base, turnoverDate: "2026-12-19", sameDayArrival: false }, policy, at("09:00"));
  assert.equal(stale?.state, "stale_unfinished");
  const f1 = evaluateTurnoverSla(base, policy, at("14:05"))!;
  const f2 = evaluateTurnoverSla({ ...base, status: "in-progress" }, policy, at("14:05"))!;
  assert.notEqual(f1.fingerprint, f2.fingerprint);
  assert.equal(slaDedupeKey(f1), "turnover-sla:v1:2026-12-21:past_checkin");
  assert.equal(evaluateAll([base, { ...base, status: "done" }], policy, at("14:05")).length, 1);
});

test("custom policy times shift the deadlines", () => {
  const late = { checkoutTime: "12:00", checkinTime: "16:00", minTurnoverMinutes: 120 };
  assert.equal(evaluateTurnoverSla(base, late, at("13:30")), null);
  assert.equal(evaluateTurnoverSla(base, late, at("14:00"))?.state, "not_started"); // latest start 14:00
  assert.equal(evaluateTurnoverSla(base, late, at("16:01"))?.state, "past_checkin");
});
