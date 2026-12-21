import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInvestorStatement,
  dateKey,
  distributionBreakdown,
  fmtMinorUsd,
  legacyEntry,
  movementEntry,
  resolveRange,
  summarizeWithholding,
  type StatementEntry,
  type WalletMeta,
} from "../src/lib/development/server/investor-statements/statement-pure";
import {
  bucketsFromMovements,
  legacyTotalsFromLedger,
  unifiedCapitalAccount,
} from "../src/lib/development/server/capital-account/capital-account-pure";

const B = (n: number) => BigInt(n);
const W1: WalletMeta = { walletId: "w1", commitmentId: "c1", commitmentCode: "C1", projectId: "p1", projectName: "Alpha" };
const W2: WalletMeta = { walletId: "w2", commitmentId: "c2", commitmentCode: "C2", projectId: null, projectName: null };

const legacy = [
  { id: "t1", walletId: "w1", transactionType: "drawdown_received", amountUsdMinor: B(30_000_00), description: null, occurredAt: new Date("2025-11-10T04:00:00Z"), distributionId: null },
  { id: "t2", walletId: "w1", transactionType: "capital_return", amountUsdMinor: B(2_000_00), description: null, occurredAt: new Date("2026-03-01T04:00:00Z"), distributionId: "d1" },
  { id: "t3", walletId: "w1", transactionType: "profit_distribution", amountUsdMinor: B(500_00), description: null, occurredAt: new Date("2026-03-01T04:00:00Z"), distributionId: "d1" },
  { id: "t4", walletId: "w1", transactionType: "wallet_hold_set", amountUsdMinor: B(5_00), description: null, occurredAt: new Date("2026-04-01T04:00:00Z"), distributionId: null },
  { id: "t5", walletId: "w1", transactionType: "wallet_withdrawal", amountUsdMinor: B(-1_000_00), description: null, occurredAt: new Date("2026-05-01T04:00:00Z"), distributionId: null },
];
const movs = [
  { id: "m1", walletId: "w2", movementType: "capital_contribution", affectsBalance: "cash", amountMinor: B(50_000_00), status: "recorded", reason: null, effectedAt: new Date("2026-02-01T04:00:00Z"), relatedDistributionId: null },
  { id: "m2", walletId: "w2", movementType: "withdrawal_request", affectsBalance: "pending_distribution", amountMinor: B(-25_00), status: "pending", reason: null, effectedAt: new Date("2026-02-02T04:00:00Z"), relatedDistributionId: null },
  { id: "m3", walletId: "w2", movementType: "capital_contribution", affectsBalance: "committed", amountMinor: B(7_00), status: "recorded", reason: null, effectedAt: new Date("2026-06-01T04:00:00Z"), relatedDistributionId: null },
];
const entries: StatementEntry[] = [
  ...legacy.map(legacyEntry),
  ...movs.map(movementEntry).filter((e): e is StatementEntry => e !== null),
];

test("pending movements never become lines", () => {
  assert.equal(entries.some((e) => e.key === "mv:m2"), false);
});

test("sum of lines = movement; closing = opening + movement (per section and total)", () => {
  const st = buildInvestorStatement(entries, [W1, W2], "2026-01-01", "2026-12-31");
  for (const sec of st.sections) {
    assert.equal(sec.closingBalance, sec.openingBalance + sec.lines.reduce((s, l) => s + l.cashEffect, B(0)));
    assert.equal(sec.movement, sec.lines.reduce((s, l) => s + l.cashEffect, B(0)));
    assert.equal(sec.totals.reduce((s, t) => s + t.cashEffect, B(0)), sec.movement);
  }
  assert.equal(st.total.closingBalance, st.total.openingBalance + st.total.movement);
  assert.equal(st.sections.length, 2);
});

test("opening carries prior-year entries (2025 drawdown)", () => {
  const st = buildInvestorStatement(entries, [W1, W2], "2026-01-01", "2026-12-31");
  const alpha = st.sections.find((s) => s.projectId === "p1")!;
  assert.equal(alpha.openingBalance, B(30_000_00));
  // +2000 +500 +0 (hold) -1000
  assert.equal(alpha.closingBalance, B(30_000_00 + 2_000_00 + 500_00 - 1_000_00));
});

test("closing at far-future end = unified capital account cash + hold (reconciles to the ledger)", () => {
  const lg = legacyTotalsFromLedger(legacy.map((l) => ({ transactionType: l.transactionType, amountUsdMinor: l.amountUsdMinor })));
  const bk = bucketsFromMovements(movs.map((m) => ({ movementType: m.movementType, affectsBalance: m.affectsBalance, amountMinor: m.amountMinor, status: m.status })));
  const acct = unifiedCapitalAccount(lg, bk, B(0));
  const st = buildInvestorStatement(entries, [W1, W2], "2000-01-01", "2999-12-31");
  assert.equal(st.total.closingBalance, acct.cash + acct.hold);
  assert.equal(st.total.cumulativeAtClose.contributed, acct.contributed);
  assert.equal(st.total.cumulativeAtClose.returned, acct.returnedCapital);
  assert.equal(st.total.cumulativeAtClose.profit, acct.profitDistributed);
  assert.equal(st.total.cumulativeAtClose.withdrawn, acct.withdrawn);
});

test("non-cash bucket lines do not move the wallet balance", () => {
  const st = buildInvestorStatement(entries, [W1, W2], "2026-01-01", "2026-12-31");
  const co = st.sections.find((s) => s.projectId === null)!;
  assert.equal(co.closingBalance, B(50_000_00));
  assert.ok(co.lines.some((l) => l.key === "mv:m3" && l.cashEffect === B(0)));
});

test("empty year: zero movement, opening carried, no lines", () => {
  const st = buildInvestorStatement(entries, [W1, W2], "2030-01-01", "2030-12-31");
  assert.equal(st.total.movement, B(0));
  assert.equal(st.total.openingBalance, st.total.closingBalance);
  assert.equal(st.sections.every((s) => s.lines.length === 0), true);
  const none = buildInvestorStatement([], [], "2026-01-01", "2026-12-31");
  assert.equal(none.sections.length, 0);
  assert.equal(none.total.closingBalance, B(0));
});

test("dateKey uses Bali time (UTC+8)", () => {
  assert.equal(dateKey(new Date("2026-12-31T17:00:00Z")), "2027-01-01");
  assert.equal(dateKey(new Date("2026-12-31T15:59:00Z")), "2026-12-31");
});

test("resolveRange", () => {
  assert.deepEqual(resolveRange({ year: "2025" }, "2026-12-21"), { from: "2025-01-01", to: "2025-12-31" });
  assert.deepEqual(resolveRange({}, "2026-12-21"), { from: "2026-01-01", to: "2026-12-31" });
  assert.ok("error" in resolveRange({ from: "2026-02-30", to: "2026-03-01" }, "2026-12-21"));
  assert.ok("error" in resolveRange({ from: "2026-05-01", to: "2026-04-01" }, "2026-12-21"));
  assert.ok("error" in resolveRange({ from: "2026-05-01" }, "2026-12-21"));
  assert.ok("error" in resolveRange({ year: "1800" }, "2026-12-21"));
});

test("withholding summary groups by tax type and nets", () => {
  const s = summarizeWithholding([
    { id: "a", date: "2026-03-01", code: "T1", description: "x", taxTypeId: "k1", taxTypeName: "PPh 23", ratePercent: "2.0000", grossUsdMinor: B(1000_00), withheldUsdMinor: B(20_00), relatedDistributionId: null },
    { id: "b", date: "2026-04-01", code: "T2", description: "y", taxTypeId: "k1", taxTypeName: "PPh 23", ratePercent: "2.0000", grossUsdMinor: B(500_00), withheldUsdMinor: B(10_00), relatedDistributionId: "d1" },
  ], "2026-01-01", "2026-12-31");
  assert.equal(s.groups.length, 1);
  assert.equal(s.withheldUsdMinor, B(30_00));
  assert.equal(s.netUsdMinor, B(1470_00));
  const empty = summarizeWithholding([], "2026-01-01", "2026-12-31");
  assert.equal(empty.groups.length, 0);
  assert.equal(empty.withheldUsdMinor, B(0));
});

test("distribution breakdown reads stored values, no recompute", () => {
  const b = distributionBreakdown({
    distributionType: "mixed", totalAmountUsdMinor: B(1000_00),
    poolCapitalReturnUsdMinor: B(600_00), poolProfitUsdMinor: B(400_00), poolAllocationCount: 2,
    mine: { commitmentCode: "C1", capitalReturnUsdMinor: B(300_00), profitUsdMinor: B(100_00), totalUsdMinor: B(400_00), outstandingCapitalAtDeclareUsdMinor: B(900_00), profitSharePercentUsed: "25.0000", status: "executed" },
  });
  assert.equal(b.steps[0].shareBp, 5000);
  assert.equal(b.steps[1].shareBp, 2500);
  assert.equal(b.shareOfTotalBp, 4000);
  assert.equal(b.sumsMatchTotal, true);
  assert.equal(distributionBreakdown({ distributionType: "mixed", totalAmountUsdMinor: B(0), poolCapitalReturnUsdMinor: B(0), poolProfitUsdMinor: B(0), poolAllocationCount: 0, mine: { commitmentCode: "C", capitalReturnUsdMinor: B(0), profitUsdMinor: B(0), totalUsdMinor: B(0), outstandingCapitalAtDeclareUsdMinor: B(0), profitSharePercentUsed: "0", status: "pending" } }).shareOfTotalBp, null);
});

test("fmtMinorUsd", () => {
  assert.equal(fmtMinorUsd(B(123456789)), "$1,234,567.89");
  assert.equal(fmtMinorUsd(B(-5)), "-$0.05");
});
