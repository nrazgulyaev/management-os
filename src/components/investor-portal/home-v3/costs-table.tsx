import type { InvestorProjectCosts } from "@/features/investor-portal/investor-costs";
import { costBar, usdShort } from "@/features/investor-portal/investor-home-math";
import { CardHead } from "@/components/portal/portal-blocks";

/** Every construction cost line against its budget, one card per project. */
export function CostsTable({ costs }: { costs: InvestorProjectCosts[] }) {
  const shown = costs.filter((c) => c.categories.length > 0);
  return (
    <section className="portal-section">
      <CardHead title={<>Every construction <em>cost</em></>} note="Open to you until handover" href="/investor-portal/costs" link="All costs and payments" />
      <div className="villa-grid">
        {shown.map((c) => (
          <div key={c.projectId} className="soft-card cost-card">
            <p className="h">
              <span>{c.projectName}</span>
              <b>{usdShort(c.totals.actual)}</b>
              <small>{c.totals.budgeted > 0n ? `spent of ${usdShort(c.totals.budgeted)}` : "spent, no budget set"}</small>
            </p>
            <ul>
              {c.categories.map((r) => {
                const bar = costBar({ budgeted: r.budgetedUsdMinor, committed: r.committedUsdMinor, actual: r.actualUsdMinor });
                const over = bar.overBudget ? usdShort(-bar.remaining) : null;
                return (
                  <li key={r.categoryCode} data-over={over ? "" : undefined}>
                    <span className="n">{r.categoryName}</span>
                    <span className="v">
                      {usdShort(r.actualUsdMinor)}
                      {r.budgetedUsdMinor > 0n && <small> of {usdShort(r.budgetedUsdMinor)}</small>}
                    </span>
                    <span className="bar" aria-hidden>
                      <i style={{ width: `${bar.actualPct}%` }} />
                      <i data-tone="ordered" style={{ width: `${bar.committedPct}%` }} />
                    </span>
                    {over ? <small className="o">{over} over the budget</small>
                      : r.committedUsdMinor > 0n ? <small className="o">{usdShort(r.committedUsdMinor)} more ordered</small> : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
