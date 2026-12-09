/**
 * Investor-portal withdrawals draw on the wallet's TOTAL available amount
 * (bucket cash + legacy available balance) — founder decision 2026-12-08.
 * Execution debits bucket cash first, then the legacy balance, each in its
 * own ledger, so the capital-account replay still reconciles.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  bucketsFromMovements,
  legacyTotalsFromLedger,
  splitWithdrawal,
  unifiedCapitalAccount,
  withdrawableCash,
} from "../src/lib/development/server/capital-account/capital-account-pure";

const B = (n: number) => BigInt(n);
const read = (p: string) => readFileSync(p, "utf8");

test("withdrawable = bucket cash + legacy available, negatives ignored", () => {
  assert.equal(withdrawableCash({ cashBalanceMinor: B(100), availableBalanceUsdMinor: B(900) }), B(1000));
  assert.equal(withdrawableCash({ cashBalanceMinor: B(0), availableBalanceUsdMinor: B(500) }), B(500));
  assert.equal(withdrawableCash({ cashBalanceMinor: B(-50), availableBalanceUsdMinor: B(200) }), B(200));
});

test("split takes bucket cash first, then the legacy balance", () => {
  const w = { cashBalanceMinor: B(300), availableBalanceUsdMinor: B(700) };
  assert.deepEqual(splitWithdrawal(B(200), w), { fromCash: B(200), fromAvailable: B(0) });
  assert.deepEqual(splitWithdrawal(B(800), w), { fromCash: B(300), fromAvailable: B(500) });
  assert.deepEqual(splitWithdrawal(B(1000), w), { fromCash: B(300), fromAvailable: B(700) });
  assert.equal(splitWithdrawal(B(1001), w), null);
  assert.equal(splitWithdrawal(B(0), w), null);
  // Drawdown-only wallet (the case that used to be refused).
  assert.deepEqual(
    splitWithdrawal(B(400), { cashBalanceMinor: B(0), availableBalanceUsdMinor: B(500) }),
    { fromCash: B(0), fromAvailable: B(400) },
  );
});

test("a split withdrawal replays to the right unified cash", () => {
  // Wallet: 700 drawn (legacy) + 300 distributed to bucket cash; withdraw 800.
  const split = splitWithdrawal(B(800), { cashBalanceMinor: B(300), availableBalanceUsdMinor: B(700) })!;
  const legacy = legacyTotalsFromLedger([
    { transactionType: "drawdown_received", amountUsdMinor: B(700) },
    { transactionType: "wallet_withdrawal", amountUsdMinor: -split.fromAvailable },
  ]);
  const buckets = bucketsFromMovements([
    { movementType: "profit_distribution", affectsBalance: "cash", amountMinor: B(300), status: "recorded" },
    { movementType: "withdrawal_executed", affectsBalance: "cash", amountMinor: -split.fromCash, status: "recorded" },
  ]);
  const acct = unifiedCapitalAccount(legacy, buckets, B(0));
  assert.equal(acct.cash, B(200));
  assert.equal(acct.withdrawn, B(800));
});

test("submit + execute use the total, row-locked, per-ledger writes", () => {
  const src = read("src/lib/development/server/investor-portal-requests/request-actions.ts");
  assert.match(src, /withdrawableCash\(/);
  assert.match(src, /splitWithdrawal\(/);
  assert.match(src, /\.for\("update"\)/);
  assert.match(src, /transactionType: "wallet_withdrawal"/);
  // Source-project wallet lookup at execute is scoped to the request's investor.
  assert.match(src, /eq\(capitalCommitments\.investorId, request\.investorId\)/);
  const page = read("src/app/(investor-portal)/investor-portal/wallet/withdraw/page.tsx");
  assert.match(page, /withdrawableCash\(/);
});
