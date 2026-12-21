import { formatMoneyMinor } from "@/lib/money";
import { MONTH_NAMES, type AnnualBlock, type AnnualSummary, type MonthTotals } from "@/features/finance/annual-summary-pure";

const COLS: { label: string; get: (m: MonthTotals) => bigint }[] = [
  { label: "Gross revenue", get: (m) => m.grossRevenueMinor },
  { label: "Fees + mgmt", get: (m) => m.feesMinor },
  { label: "Expenses", get: (m) => m.expensesMinor },
  { label: "Taxes", get: (m) => m.taxesMinor },
  { label: "Reserves", get: (m) => m.reservesMinor },
  { label: "Other", get: (m) => m.otherDeductionsMinor },
  { label: "Net to owner", get: (m) => m.netToOwnerMinor },
  { label: "Paid out", get: (m) => m.payoutsPaidMinor },
  { label: "Held (dispute)", get: (m) => m.heldDisputedMinor },
];

function Block({ block, currency }: { block: AnnualBlock; currency: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="data">
        <thead>
          <tr>
            <th>Month</th>
            {COLS.map((c) => (
              <th key={c.label} className="num">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.months.map((m) => (
            <tr key={m.month}>
              <td>
                {MONTH_NAMES[m.month - 1]}
                {m.disputedCount > 0 && <span className="text-danger"> · disputed</span>}
              </td>
              {COLS.map((c) => (
                <td key={c.label} className="num">{m.statementCount ? formatMoneyMinor(c.get(m), currency) : "—"}</td>
              ))}
            </tr>
          ))}
          <tr className="font-semibold">
            <td>Total</td>
            {COLS.map((c) => (
              <td key={c.label} className="num">{formatMoneyMinor(c.get(block.totals), currency)}</td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function AnnualSummaryView({ summary }: { summary: AnnualSummary }) {
  if (summary.currencies.length === 0) {
    return <p className="text-[13px] text-ink-3">No approved or paid statements for {summary.year}.</p>;
  }
  return (
    <div className="space-y-6">
      {summary.currencies.map((c) => (
        <section key={c.currency} className="card p-4 space-y-4">
          <h2 className="text-[14px] font-semibold">All villas · {c.currency}</h2>
          <Block block={c} currency={c.currency} />
          {c.villas.length > 1 &&
            c.villas.map((v) => (
              <div key={v.villaId ?? "none"}>
                <h3 className="text-[13px] font-semibold mb-2">{v.villaLabel}</h3>
                <Block block={v} currency={c.currency} />
              </div>
            ))}
        </section>
      ))}
      <p className="text-[12px] text-ink-3">
        Annual summary of monthly statements: the sum of approved and paid monthly statements for {summary.year}. It is
        not a tax filing. Amounts in different currencies are never combined.
      </p>
    </div>
  );
}
