/**
 * Phase 4 #4 — construction spend → GL: account mapping, USD maths, balance
 * by construction, FX difference on payment, reversals, and the wiring
 * (payment / manual txn / delete / void post or reverse in the same tx).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GL,
  costAccountFor,
  mirrorLines,
  planBillEntry,
  planBillPaymentEntry,
  planTransactionEntry,
  toUsdCents,
  type PlannedLine,
} from "../src/lib/development/server/general-ledger/construction-gl-pure";

const read = (p: string) => readFileSync(p, "utf8");
const B = (n: number) => BigInt(n);
const sum = (ls: PlannedLine[], side: "debitMinor" | "creditMinor") =>
  ls.reduce((s, l) => s + (l[side] ?? B(0)), B(0));
const balanced = (ls: PlannedLine[]) => sum(ls, "debitMinor") === sum(ls, "creditMinor");

test("USD conversion: IDR / USDT / USD", () => {
  assert.equal(toUsdCents(B(1_600_000_000), "IDR", 16000), B(100_000)); // Rp16,000,000 = $1,000
  assert.equal(toUsdCents(B(5_000_000), "USDT", 1), B(500)); // 5 USDT
  assert.equal(toUsdCents(B(123), "USD", 0), B(123));
  assert.throws(() => toUsdCents(B(1), "IDR", 0));
});

test("cost account: capex → WIP, opex → Opex, uncategorised by project", () => {
  assert.equal(costAccountFor("capex", false), GL.wip);
  assert.equal(costAccountFor("opex", true), GL.opex);
  assert.equal(costAccountFor(null, true), GL.wip);
  assert.equal(costAccountFor(null, false), GL.opex);
});

test("bill accrual: per-line accounts + input VAT, AP = Σ debits (balanced)", () => {
  const plan = planBillEntry({
    currency: "IDR",
    fx: 16000,
    subtotalMinor: B(1_000_000_000),
    taxMinor: B(110_000_000),
    hasProject: true,
    lines: [
      { subtotalMinor: B(700_000_000), categoryType: "capex" },
      { subtotalMinor: B(300_000_000), categoryType: "opex" },
    ],
  })!;
  const by = (c: string) => plan.lines.find((l) => l.accountCode === c);
  assert.equal(by(GL.wip)?.debitMinor, B(43_750)); // Rp7,000,000 / 16000
  assert.equal(by(GL.opex)?.debitMinor, B(18_750));
  assert.equal(by(GL.inputVat)?.debitMinor, B(6_875));
  assert.equal(by(GL.ap)?.creditMinor, B(69_375));
  assert.equal(plan.apUsd, B(69_375));
  assert.ok(balanced(plan.lines));
});

test("bill accrual: odd rounding still balances; header gap → default account", () => {
  const plan = planBillEntry({
    currency: "IDR",
    fx: 15873.3,
    subtotalMinor: B(1_000_001),
    taxMinor: B(333),
    hasProject: false,
    lines: [{ subtotalMinor: B(333_333), categoryType: "capex" }],
  })!;
  assert.ok(balanced(plan.lines));
  assert.ok(plan.lines.some((l) => l.accountCode === GL.opex && (l.debitMinor ?? B(0)) > B(0)));
  assert.equal(planBillEntry({ currency: "USD", fx: 1, subtotalMinor: B(0), taxMinor: B(0), hasProject: true, lines: [] }), null);
});

test("bill payment: clears AP at bill rate, cash at payment USD, FX to 5900", () => {
  // Same rate: no FX line.
  const same = planBillPaymentEntry({ billApUsd: B(100_000), billTotalMinor: B(1_600_000_000), paidMinor: B(800_000_000), cashUsd: B(50_000) })!;
  assert.deepEqual(same.map((l) => l.accountCode).sort(), [GL.cash, GL.ap].sort());
  assert.ok(balanced(same));
  // Rupiah weakened → paid fewer dollars → FX gain (credit 5900).
  const gain = planBillPaymentEntry({ billApUsd: B(100_000), billTotalMinor: B(1_600_000_000), paidMinor: B(1_600_000_000), cashUsd: B(98_000) })!;
  assert.equal(gain.find((l) => l.accountCode === GL.fx)?.creditMinor, B(2_000));
  assert.ok(balanced(gain));
  // Rupiah strengthened → FX loss (debit 5900).
  const loss = planBillPaymentEntry({ billApUsd: B(100_000), billTotalMinor: B(1_600_000_000), paidMinor: B(1_600_000_000), cashUsd: B(101_500) })!;
  assert.equal(loss.find((l) => l.accountCode === GL.fx)?.debitMinor, B(1_500));
  assert.ok(balanced(loss));
});

test("bank rows: mapping by direction / category / capital link", () => {
  const base = { amountUsdMinor: B(1_000), hasProject: true, isDrawdown: false, distributionType: null, categoryType: null };
  const first = (l: PlannedLine[] | null) => l![0].accountCode;
  const second = (l: PlannedLine[] | null) => l![1].accountCode;
  assert.equal(first(planTransactionEntry({ ...base, direction: "outflow", categoryType: "capex" })), GL.wip);
  assert.equal(first(planTransactionEntry({ ...base, direction: "outflow", categoryType: "opex" })), GL.opex);
  assert.equal(first(planTransactionEntry({ ...base, direction: "outflow" })), GL.suspense);
  assert.equal(first(planTransactionEntry({ ...base, direction: "outflow", distributionType: "capital_return" })), GL.investorCapital);
  assert.equal(first(planTransactionEntry({ ...base, direction: "outflow", distributionType: "profit_distribution" })), GL.retained);
  assert.equal(second(planTransactionEntry({ ...base, direction: "inflow", isDrawdown: true })), GL.investorCapital);
  assert.equal(second(planTransactionEntry({ ...base, direction: "inflow", categoryType: "sale_income" })), GL.salesRevenue);
  assert.equal(second(planTransactionEntry({ ...base, direction: "inflow" })), GL.suspense);
  assert.equal(planTransactionEntry({ ...base, direction: "internal_transfer" }), null);
  assert.equal(planTransactionEntry({ ...base, direction: "outflow", amountUsdMinor: B(0) }), null);
});

test("reversal mirrors every line", () => {
  const m = mirrorLines([
    { accountCode: GL.wip, debitMinor: B(10), creditMinor: B(0) },
    { accountCode: GL.ap, debitMinor: B(0), creditMinor: B(10) },
  ]);
  assert.deepEqual(m, [
    { accountCode: GL.wip, creditMinor: B(10) },
    { accountCode: GL.ap, debitMinor: B(10) },
  ]);
});

test("wiring: posted in the same tx as the business write; reversals on delete / void", () => {
  const bills = read("src/lib/development/server/invoices/vendor-bills.ts");
  assert.match(bills, /relatedInvoiceId: inv\.id/);
  assert.match(bills, /postTransactionToGl\(tx, organizationId, txn\.id\)/);

  const txa = read("src/lib/development/server/transaction-actions.ts");
  assert.match(txa, /postTransactionToGl\(tx, organizationId, res\.id\)/);
  assert.match(txa, /reverseGlEntry\(\s*tx,/);

  const inv = read("src/lib/development/server/invoices/invoice-actions.ts");
  assert.match(inv, /reverseGlEntry\(tx, organizationId, BILL_SOURCE/);

  const core = read("src/lib/development/server/transaction-core.ts");
  assert.match(core, /parsed\.relatedInvoiceId[\s\S]{0,400}eq\(devInvoices\.organizationId, organizationId\)/);

  const pj = read("src/lib/development/server/general-ledger/post-journal.ts");
  assert.match(pj, /executor \?\? getDb\(\)/);

  const auto = read("src/lib/development/server/general-ledger/auto-post.ts");
  assert.match(auto, /currency: "USD"/);

  const ja = read("src/lib/development/server/general-ledger/journal-actions.ts");
  const seed = ja.slice(ja.indexOf("export async function seedChartOfAccountsAction"));
  assert.match(seed.slice(0, 600), /requireOrgId\(\)[\s\S]*requireInternalUser\(\)/);
  assert.match(seed, /onConflictDoNothing/);

  assert.match(read("drizzle/0194_dev_transaction_invoice_link.sql"), /ADD COLUMN IF NOT EXISTS related_invoice_id uuid/);
});
