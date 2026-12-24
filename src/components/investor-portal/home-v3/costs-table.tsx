import Link from "next/link";
import type { InvestorProjectCosts } from "@/features/investor-portal/investor-costs";
import { usdShort } from "@/features/investor-portal/investor-home-math";

const OK = { bg: "var(--t-accent-weak)", fg: "var(--t-accent)" };
const NEU = { bg: "#F2F2EC", fg: "var(--t-ink-2)" };
const BAD = { bg: "var(--danger-weak, #F6E2DA)", fg: "var(--danger, #9A3412)" };

function rowView(r: { budgetedUsdMinor: bigint; committedUsdMinor: bigint; actualUsdMinor: bigint }) {
  const budget = Number(r.budgetedUsdMinor);
  const spent = Math.max(0, Number(r.actualUsdMinor));
  const ordered = Math.max(0, Number(r.committedUsdMinor));
  const used = spent + ordered;
  if (budget <= 0) {
    return { pill: "No budget", tone: NEU, pct: 0, bar: "var(--t-accent-fill)" };
  }
  const pct = Math.min(100, (used / budget) * 100);
  if (used > budget) {
    return {
      pill: `Over ${usdShort(BigInt(Math.round(used - budget)))}`,
      tone: BAD,
      pct,
      bar: "var(--t-signal)",
    };
  }
  return {
    pill: `Under ${usdShort(BigInt(Math.round(budget - used)))}`,
    tone: used / budget >= 0.9 ? NEU : OK,
    pct,
    bar: "var(--t-accent-fill)",
  };
}

/** Every construction cost line, open to the investor until handover. */
export function CostsTable({ costs }: { costs: InvestorProjectCosts[] }) {
  const tot = costs.reduce(
    (a, c) => ({
      b: a.b + c.totals.budgeted,
      s: a.s + c.totals.actual,
    }),
    { b: 0n, s: 0n },
  );
  const th = "py-2 font-medium text-[12px]";
  return (
    <section
      aria-labelledby="inv-costs-h"
      className="min-w-0"
      style={{ background: "var(--t-paper)", borderRadius: 22, border: "1px solid var(--t-line)", padding: 24 }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
        <h2 id="inv-costs-h" className="tx-serif m-0 text-[30px]">
          Every construction cost, <em>open to you</em>
        </h2>
        <Link
          href="/investor-portal/costs"
          className="inline-flex items-center text-[14px] font-medium"
          style={{ color: "var(--t-accent)", minHeight: 44 }}
        >
          All costs and transactions →
        </Link>
      </div>
      <p className="m-0 mb-3 text-[14px]" style={{ color: "var(--t-ink-3)" }}>
        Visible until handover.
        {tot.b > 0n ? ` Spent ${usdShort(tot.s)} of a ${usdShort(tot.b)} budget.` : ""}
      </p>
      {costs.length === 0 || costs.every((c) => c.categories.length === 0) ? (
        <p className="m-0 text-[14px]" style={{ color: "var(--t-ink-3)" }}>
          No construction costs are booked to your projects yet. They appear here as soon as the
          first budget line or payment is recorded.
        </p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", minWidth: 640, borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "var(--t-ink-3)" }}>
                <th className={th}>Trade</th>
                <th className={`${th} text-right`}>Budget</th>
                <th className={`${th} text-right`}>Spent</th>
                <th className={`${th} text-right`}>Ordered</th>
                <th className={`${th} text-right`}>Variance</th>
                <th className={th} style={{ paddingLeft: 24 }}>Progress</th>
              </tr>
            </thead>
            <tbody>
              {costs.map((c, i) => (
                <ProjectRows key={`${c.projectId}-${i}`} c={c} showName={costs.length > 1} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ProjectRows({ c, showName }: { c: InvestorProjectCosts; showName: boolean }) {
  return (
    <>
      {showName ? (
        <tr style={{ borderTop: "1px solid var(--t-line-soft)" }}>
          <th colSpan={6} scope="colgroup" className="text-left pt-4 pb-1 text-[13px] font-semibold">
            {c.projectName}
          </th>
        </tr>
      ) : null}
      {c.categories.map((r) => {
        const v = rowView(r);
        return (
          <tr key={`${c.projectId}-${r.categoryCode}`} style={{ borderTop: "1px solid var(--t-line-soft)" }}>
            <td style={{ padding: "14px 8px 14px 0", fontWeight: 500 }}>{r.categoryName}</td>
            <td className="text-right">{r.budgetedUsdMinor > 0n ? usdShort(r.budgetedUsdMinor) : "—"}</td>
            <td className="text-right">{usdShort(r.actualUsdMinor)}</td>
            <td className="text-right">{r.committedUsdMinor > 0n ? usdShort(r.committedUsdMinor) : "—"}</td>
            <td className="text-right">
              <span
                style={{
                  display: "inline-block",
                  padding: "3px 8px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 600,
                  background: v.tone.bg,
                  color: v.tone.fg,
                  whiteSpace: "nowrap",
                }}
              >
                {v.pill}
              </span>
            </td>
            <td style={{ paddingLeft: 24, width: "26%" }}>
              <div
                role="img"
                aria-label={`${r.categoryName}: ${Math.round(v.pct)}% of budget used`}
                style={{ height: 8, borderRadius: 4, background: "#F0F0E8", overflow: "hidden", minWidth: 80 }}
              >
                <div style={{ width: `${v.pct}%`, height: "100%", borderRadius: 4, background: v.bar }} />
              </div>
            </td>
          </tr>
        );
      })}
    </>
  );
}
