/**
 * Construction spend → general ledger (Stage 10.7 Phase 4 #4). PURE — the
 * account mapping and the USD maths, unit-testable without a DB.
 *
 * The Dev-OS GL is kept in USD (the reporting currency every Dev-OS money
 * row already carries): mixing IDR and USD minor units in one trial balance
 * would be meaningless. Original-currency amounts stay on the source rows.
 *
 * Accrual mapping (standard chart, chart-of-accounts.ts):
 *   Vendor bill        Dr 1500 WIP (capex / project) | 5000 Opex
 *                      Dr 1400 Input VAT
 *                      Cr 2000 Accounts Payable
 *   Bill payment       Dr 2000 AP (at the bill's USD rate)
 *                      Cr 1000 Cash & Bank (at the payment's USD amount)
 *                      ± 5900 FX gain/loss (the difference)
 *   Other bank rows    outflow: Dr 1500 capex | 5000 opex | 3000/3900
 *                      distributions | 2900 suspense (uncategorised)
 *                      → Cr 1000
 *                      inflow:  Dr 1000 → Cr 3000 drawdown | 4200 sale |
 *                      4100 fee | 1500/5000 refund | 2900 suspense
 */

export const GL = {
  cash: "1000",
  inputVat: "1400",
  wip: "1500",
  ap: "2000",
  suspense: "2900",
  investorCapital: "3000",
  retained: "3900",
  feeIncome: "4100",
  salesRevenue: "4200",
  opex: "5000",
  fx: "5900",
} as const;

export const CONSTRUCTION_GL_CODES: readonly string[] = Object.values(GL);

export interface PlannedLine {
  accountCode: string;
  debitMinor?: bigint;
  creditMinor?: bigint;
  lineMemo?: string;
}

const ZERO = BigInt(0);

/** Minor units of `currency` → USD cents. fx = currency units per 1 USD. */
export function toUsdCents(minor: bigint, currency: string, fx: number): bigint {
  if (currency === "USD") return minor;
  if (!(fx > 0)) throw new Error(`No FX rate for ${currency}.`);
  const scale = currency === "USDT" ? 1_000_000 : 100;
  return BigInt(Math.round((Number(minor) / scale / fx) * 100));
}

/** Debit account for a cost category type (dev_cost_categories.category_type). */
export function costAccountFor(categoryType: string | null, hasProject: boolean): string {
  if (categoryType === "capex") return GL.wip;
  if (categoryType === "opex") return GL.opex;
  return hasProject ? GL.wip : GL.opex;
}

/** Merge lines on the same account + side (keeps entries short). */
function merge(lines: PlannedLine[]): PlannedLine[] {
  const out = new Map<string, PlannedLine>();
  for (const l of lines) {
    const side = l.debitMinor ? "D" : "C";
    const amt = l.debitMinor ?? l.creditMinor ?? ZERO;
    if (amt <= ZERO) continue;
    const k = `${l.accountCode}:${side}`;
    const prev = out.get(k);
    if (prev) {
      if (side === "D") prev.debitMinor = (prev.debitMinor ?? ZERO) + amt;
      else prev.creditMinor = (prev.creditMinor ?? ZERO) + amt;
    } else {
      out.set(k, { ...l });
    }
  }
  return [...out.values()];
}

export interface BillForGl {
  currency: string;
  fx: number;
  subtotalMinor: bigint;
  taxMinor: bigint;
  hasProject: boolean;
  lines: Array<{ subtotalMinor: bigint; categoryType: string | null }>;
}

/**
 * Bill accrual. AP (credit) = Σ debits, so the entry always balances even
 * after per-line USD rounding. Returns null for a zero bill.
 */
export function planBillEntry(b: BillForGl): { lines: PlannedLine[]; apUsd: bigint } | null {
  const debits: PlannedLine[] = [];
  let linesTotal = ZERO;
  for (const l of b.lines) {
    linesTotal += l.subtotalMinor;
    debits.push({
      accountCode: costAccountFor(l.categoryType, b.hasProject),
      debitMinor: toUsdCents(l.subtotalMinor, b.currency, b.fx),
    });
  }
  // Header subtotal is authoritative; any gap (e.g. no lines) → default cost account.
  const gap = b.subtotalMinor - linesTotal;
  if (gap > ZERO) {
    debits.push({
      accountCode: costAccountFor(null, b.hasProject),
      debitMinor: toUsdCents(gap, b.currency, b.fx),
    });
  }
  if (b.taxMinor > ZERO) {
    debits.push({ accountCode: GL.inputVat, debitMinor: toUsdCents(b.taxMinor, b.currency, b.fx) });
  }
  const merged = merge(debits);
  const apUsd = merged.reduce((s, l) => s + (l.debitMinor ?? ZERO), ZERO);
  if (apUsd <= ZERO) return null;
  return { lines: [...merged, { accountCode: GL.ap, creditMinor: apUsd }], apUsd };
}

/**
 * Payment of a posted bill: clears AP at the bill's rate, cash at the
 * payment's USD amount, FX difference to 5900.
 *   apPortion = round(billApUsd × paid / billTotal)
 */
export function planBillPaymentEntry(p: {
  billApUsd: bigint;
  billTotalMinor: bigint;
  paidMinor: bigint;
  cashUsd: bigint;
}): PlannedLine[] | null {
  if (p.billTotalMinor <= ZERO || p.paidMinor <= ZERO) return null;
  const apPortion = (p.billApUsd * p.paidMinor * BigInt(2) + p.billTotalMinor) / (p.billTotalMinor * BigInt(2));
  const lines: PlannedLine[] = [
    { accountCode: GL.ap, debitMinor: apPortion },
    { accountCode: GL.cash, creditMinor: p.cashUsd },
  ];
  const diff = apPortion - p.cashUsd;
  if (diff > ZERO) lines.push({ accountCode: GL.fx, creditMinor: diff, lineMemo: "FX gain" });
  if (diff < ZERO) lines.push({ accountCode: GL.fx, debitMinor: -diff, lineMemo: "FX loss" });
  const out = lines.filter((l) => (l.debitMinor ?? l.creditMinor ?? ZERO) > ZERO);
  return out.length >= 2 ? out : null;
}

export interface TxnForGl {
  direction: "inflow" | "outflow" | "internal_transfer" | string;
  amountUsdMinor: bigint;
  categoryType: string | null;
  hasProject: boolean;
  isDrawdown: boolean;
  /** distributions.distribution_type when the row pays a distribution. */
  distributionType: string | null;
}

/** A bank row that is not a bill payment. Null = nothing to post. */
export function planTransactionEntry(t: TxnForGl): PlannedLine[] | null {
  const amt = t.amountUsdMinor;
  if (amt <= ZERO || t.direction === "internal_transfer") return null;
  let counter: string;
  if (t.direction === "outflow") {
    if (t.distributionType) {
      counter = t.distributionType === "capital_return" ? GL.investorCapital : GL.retained;
    } else if (t.categoryType === "capex" || t.categoryType === "opex") {
      counter = costAccountFor(t.categoryType, t.hasProject);
    } else if (t.categoryType === "sale_income") {
      counter = GL.salesRevenue; // refund
    } else if (t.categoryType === "fee_income") {
      counter = GL.feeIncome;
    } else {
      counter = GL.suspense;
    }
    return [
      { accountCode: counter, debitMinor: amt },
      { accountCode: GL.cash, creditMinor: amt },
    ];
  }
  if (t.direction === "inflow") {
    if (t.isDrawdown) counter = GL.investorCapital;
    else if (t.categoryType === "sale_income") counter = GL.salesRevenue;
    else if (t.categoryType === "fee_income") counter = GL.feeIncome;
    else if (t.categoryType === "capex" || t.categoryType === "opex") {
      counter = costAccountFor(t.categoryType, t.hasProject); // refund / rebate
    } else counter = GL.suspense;
    return [
      { accountCode: GL.cash, debitMinor: amt },
      { accountCode: counter, creditMinor: amt },
    ];
  }
  return null;
}

/** Mirror of an entry (reversal): swap debit and credit on every line. */
export function mirrorLines(
  lines: ReadonlyArray<{ accountCode: string; debitMinor: bigint; creditMinor: bigint }>,
): PlannedLine[] {
  return lines.map((l) =>
    l.debitMinor > ZERO
      ? { accountCode: l.accountCode, creditMinor: l.debitMinor }
      : { accountCode: l.accountCode, debitMinor: l.creditMinor },
  );
}
