/**
 * Year-end owner summary — PURE roll-up (no I/O, no server-only).
 *
 * Built ONLY from stored monthly owner_statements rows (the ledger generator's
 * output) plus the payout lines that settle them. It never recomputes anything
 * from bookings: every total is a plain sum of stored statement columns, so
 * annual totals == sum of the monthly statements by construction (and tested).
 *
 * This is an "annual summary of monthly statements" — NOT a tax filing.
 *
 * Multi-owner splits: the generator already materialises ONE statement row per
 * (owner, villa, month) with that owner's allocated share, so summing a given
 * owner's rows respects their share, and summing a villa's rows across owners
 * gives the villa total. Currencies are never mixed: one block per currency.
 */

/** Statements that count toward the annual summary (issued drafts / voided never do). */
export const ANNUAL_STATEMENT_STATUSES = ["approved", "sent", "paid"] as const;

export interface AnnualStatementRow {
  id: string;
  ownerId: string;
  villaId: string | null;
  villaLabel: string | null;
  /** YYYY-MM-DD (first of month). */
  periodMonth: string;
  currency: string;
  status: string;
  ownerState: string;
  grossRevenueMinor: bigint;
  totalFeesMinor: bigint;
  managementFeeMinor: bigint;
  totalExpensesMinor: bigint;
  totalTaxesMinor: bigint;
  totalReservesMinor: bigint;
  netPayoutMinor: bigint;
}

export interface AnnualPayoutRow {
  statementId: string | null;
  currency: string;
  status: string;
  amountMinor: bigint;
}

export interface MonthTotals {
  /** 1..12 */
  month: number;
  statementCount: number;
  grossRevenueMinor: bigint;
  /** Fees + management fee. */
  feesMinor: bigint;
  expensesMinor: bigint;
  taxesMinor: bigint;
  reservesMinor: bigint;
  /** Custom deductions etc.: gross − known deductions − net (so rows always reconcile). */
  otherDeductionsMinor: bigint;
  netToOwnerMinor: bigint;
  /** Paid payout lines settling this month's statements. */
  payoutsPaidMinor: bigint;
  /** Pending/approved (not yet paid) payout lines. */
  payoutsOpenMinor: bigint;
  /** Net of statements currently under owner dispute (payout paused). */
  heldDisputedMinor: bigint;
  disputedCount: number;
}

export interface AnnualBlock {
  months: MonthTotals[];
  totals: MonthTotals;
}

export interface AnnualCurrencySummary extends AnnualBlock {
  currency: string;
  villas: ({ villaId: string | null; villaLabel: string } & AnnualBlock)[];
}

export interface AnnualSummary {
  year: number;
  currencies: AnnualCurrencySummary[];
}

function emptyMonth(month: number): MonthTotals {
  return {
    month,
    statementCount: 0,
    grossRevenueMinor: 0n,
    feesMinor: 0n,
    expensesMinor: 0n,
    taxesMinor: 0n,
    reservesMinor: 0n,
    otherDeductionsMinor: 0n,
    netToOwnerMinor: 0n,
    payoutsPaidMinor: 0n,
    payoutsOpenMinor: 0n,
    heldDisputedMinor: 0n,
    disputedCount: 0,
  };
}

function addInto(t: MonthTotals, o: MonthTotals): void {
  t.statementCount += o.statementCount;
  t.grossRevenueMinor += o.grossRevenueMinor;
  t.feesMinor += o.feesMinor;
  t.expensesMinor += o.expensesMinor;
  t.taxesMinor += o.taxesMinor;
  t.reservesMinor += o.reservesMinor;
  t.otherDeductionsMinor += o.otherDeductionsMinor;
  t.netToOwnerMinor += o.netToOwnerMinor;
  t.payoutsPaidMinor += o.payoutsPaidMinor;
  t.payoutsOpenMinor += o.payoutsOpenMinor;
  t.heldDisputedMinor += o.heldDisputedMinor;
  t.disputedCount += o.disputedCount;
}

export function monthOf(periodMonth: string): number {
  return Number(periodMonth.slice(5, 7));
}
export function yearOf(periodMonth: string): number {
  return Number(periodMonth.slice(0, 4));
}

/** True for rows that count: approved/paid and not retracted by a revision. */
export function countsTowardAnnual(r: Pick<AnnualStatementRow, "status" | "ownerState">): boolean {
  return (
    (ANNUAL_STATEMENT_STATUSES as readonly string[]).includes(r.status) && r.ownerState !== "superseded"
  );
}

function blockFrom(
  rows: AnnualStatementRow[],
  payoutsByStatement: Map<string, { paid: bigint; open: bigint }>,
): AnnualBlock {
  const months = Array.from({ length: 12 }, (_, i) => emptyMonth(i + 1));
  for (const r of rows) {
    const m = months[monthOf(r.periodMonth) - 1];
    if (!m) continue;
    const fees = r.totalFeesMinor + r.managementFeeMinor;
    const other =
      r.grossRevenueMinor - fees - r.totalExpensesMinor - r.totalTaxesMinor - r.totalReservesMinor - r.netPayoutMinor;
    const p = payoutsByStatement.get(r.id);
    const disputed = r.ownerState === "disputed";
    addInto(m, {
      month: m.month,
      statementCount: 1,
      grossRevenueMinor: r.grossRevenueMinor,
      feesMinor: fees,
      expensesMinor: r.totalExpensesMinor,
      taxesMinor: r.totalTaxesMinor,
      reservesMinor: r.totalReservesMinor,
      otherDeductionsMinor: other,
      netToOwnerMinor: r.netPayoutMinor,
      payoutsPaidMinor: p?.paid ?? 0n,
      payoutsOpenMinor: p?.open ?? 0n,
      heldDisputedMinor: disputed ? r.netPayoutMinor : 0n,
      disputedCount: disputed ? 1 : 0,
    });
  }
  const totals = emptyMonth(0);
  for (const m of months) addInto(totals, m);
  return { months, totals };
}

export function buildAnnualSummary(
  year: number,
  statements: AnnualStatementRow[],
  payouts: AnnualPayoutRow[],
): AnnualSummary {
  const rows = statements.filter((r) => yearOf(r.periodMonth) === year && countsTowardAnnual(r));
  const payoutsByStatement = new Map<string, { paid: bigint; open: bigint }>();
  for (const p of payouts) {
    if (!p.statementId) continue;
    const e = payoutsByStatement.get(p.statementId) ?? { paid: 0n, open: 0n };
    if (p.status === "paid") e.paid += p.amountMinor;
    else if (p.status === "pending" || p.status === "approved") e.open += p.amountMinor;
    payoutsByStatement.set(p.statementId, e);
  }
  const currencies = [...new Set(rows.map((r) => r.currency))].sort();
  return {
    year,
    currencies: currencies.map((currency) => {
      const cRows = rows.filter((r) => r.currency === currency);
      const villaKeys = new Map<string, { villaId: string | null; villaLabel: string }>();
      for (const r of cRows) {
        const k = r.villaId ?? "none";
        if (!villaKeys.has(k)) villaKeys.set(k, { villaId: r.villaId, villaLabel: r.villaLabel ?? "No villa" });
      }
      return {
        currency,
        ...blockFrom(cRows, payoutsByStatement),
        villas: [...villaKeys.entries()]
          .sort((a, b) => a[1].villaLabel.localeCompare(b[1].villaLabel))
          .map(([k, v]) => ({
            ...v,
            ...blockFrom(
              cRows.filter((r) => (r.villaId ?? "none") === k),
              payoutsByStatement,
            ),
          })),
      };
    }),
  };
}

export const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
