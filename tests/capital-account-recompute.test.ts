/**
 * Phase 4 #4 — capital-account recompute: replaying both wallet ledgers,
 * the unified account, residual on one wallet per investor, pending /
 * reversed movement handling, and the wiring (job, page, gated action).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  bucketsFromMovements,
  legacyTotalsFromLedger,
  movementCounts,
  residualWalletFor,
  sumAccounts,
  unifiedCapitalAccount,
} from "../src/lib/development/server/capital-account/capital-account-pure";

const read = (p: string) => readFileSync(p, "utf8");
const B = (n: number) => BigInt(n);

test("legacy ledger replays exactly like the actions write it", () => {
  const t = legacyTotalsFromLedger([
    { transactionType: "drawdown_received", amountUsdMinor: B(30_000_000) },
    { transactionType: "capital_return", amountUsdMinor: B(2_000_000) },
    { transactionType: "profit_distribution", amountUsdMinor: B(500_000) },
    { transactionType: "wallet_withdrawal", amountUsdMinor: B(-1_000_000) },
    { transactionType: "wallet_reinvest_out", amountUsdMinor: B(-3_000_000) },
    { transactionType: "wallet_hold_set", amountUsdMinor: B(400_000) },
    { transactionType: "wallet_hold_release", amountUsdMinor: B(100_000) },
    { transactionType: "adjustment", amountUsdMinor: B(-50) },
  ]);
  assert.equal(t.drawn, B(30_000_000));
  assert.equal(t.returned, B(2_000_000));
  assert.equal(t.profit, B(500_000));
  assert.equal(t.withdrawn, B(1_000_000));
  assert.equal(t.reinvested, B(3_000_000));
  assert.equal(t.hold, B(300_000));
  // 30m + 2m + 0.5m − 1m − 3m − 0.4m + 0.1m − 50
  assert.equal(t.available, B(28_199_950));
});

test("movements: recorded + reversed count, pending / voided don't", () => {
  assert.equal(movementCounts("recorded"), true);
  assert.equal(movementCounts("reversed"), true);
  assert.equal(movementCounts("pending"), false);
  assert.equal(movementCounts("voided"), false);
  const b = bucketsFromMovements([
    { movementType: "capital_contribution", affectsBalance: "cash", amountMinor: B(50_000_000), status: "recorded" },
    { movementType: "profit_distribution", affectsBalance: "cash", amountMinor: B(7_500_000), status: "recorded" },
    { movementType: "withdrawal_request", affectsBalance: "pending_distribution", amountMinor: B(-2_500_000), status: "pending" },
    // reversed original + its recorded mirror net to zero
    { movementType: "manual_adjustment", affectsBalance: "committed", amountMinor: B(900), status: "reversed" },
    { movementType: "manual_adjustment", affectsBalance: "committed", amountMinor: B(-900), status: "recorded" },
    { movementType: "withdrawal_executed", affectsBalance: "cash", amountMinor: B(-1_000_000), status: "recorded" },
  ]);
  assert.equal(b.cash, B(56_500_000));
  assert.equal(b.pendingDistribution, B(0)); // the prod case: pending request ≠ money moved
  assert.equal(b.committed, B(0));
  assert.equal(b.contributed, B(50_000_000));
  assert.equal(b.withdrawn, B(1_000_000));
});

test("unified account adds both ledgers; economic includes hold + residual", () => {
  const legacy = legacyTotalsFromLedger([
    { transactionType: "drawdown_received", amountUsdMinor: B(30_000_000) },
    { transactionType: "wallet_hold_set", amountUsdMinor: B(1_000_000) },
  ]);
  const buckets = bucketsFromMovements([
    { movementType: "capital_contribution", affectsBalance: "cash", amountMinor: B(5_000_000), status: "recorded" },
  ]);
  const a = unifiedCapitalAccount(legacy, buckets, B(2_000_000));
  assert.equal(a.contributed, B(35_000_000));
  assert.equal(a.cash, B(29_000_000 + 5_000_000));
  assert.equal(a.hold, B(1_000_000));
  assert.equal(a.economic, B(34_000_000 + 1_000_000 + 2_000_000));
  const both = sumAccounts([a, a]);
  assert.equal(both.economic, a.economic * B(2));
});

test("residual sits on ONE wallet per investor (oldest)", () => {
  const w = [
    { id: "b", createdAt: new Date("2026-03-01") },
    { id: "a", createdAt: new Date("2026-01-01") },
    { id: "c", createdAt: new Date("2026-01-01") },
  ];
  assert.equal(residualWalletFor(w), "a");
  assert.equal(residualWalletFor([]), null);
});

test("wiring: job uses the unified recompute, row-locked; page + action", () => {
  const job = read("src/lib/development/server/cron/wallet-recompute-job.ts");
  assert.match(job, /recomputeWallets\(db\)/);
  assert.doesNotMatch(job, /JOIN capital_commitments cc ON cc\.investor_id/); // the double-count query is gone

  const rc = read("src/lib/development/server/capital-account/capital-account-recompute.ts");
  assert.match(rc, /\.for\("update"\)/);

  const q = read("src/lib/development/server/capital-account/capital-account-queries.ts");
  assert.match(q, /computeInvestorCapitalAccount\(db, organizationId, investorId\)/);
  assert.match(q, /export async function listInvestorWalletTransactions[\s\S]{0,900}eq\(walletTransactions\.organizationId, organizationId\)/);

  const act = read("src/app/(development-app)/development-os/investors/[code]/capital-account/_actions.ts");
  const fn = act.slice(act.indexOf("export async function recomputeCapitalAccountAction"));
  assert.match(fn, /requireInternalUser\(\)/);
  assert.match(fn, /recomputeWallets\(requireDb\(\), \{ organizationId, investorId: input\.investorId \}\)/);
});
