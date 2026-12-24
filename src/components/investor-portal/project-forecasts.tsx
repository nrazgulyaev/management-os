import { showDate } from "@/lib/display";
import type { InvestorProjectForecast } from "@/lib/development/server/feasibility/feasibility";
import { fmtPct, fmtUsd } from "@/lib/development/feasibility/feasibility-pure";

/**
 * Developer-published Base / Downside / Upside for the investor's projects.
 * Numbers are the frozen snapshot taken when the team shared the model —
 * project-level (before financing and investor fees), not the LP's net return.
 */
export function ProjectForecasts({ forecasts }: { forecasts: InvestorProjectForecast[] }) {
  if (forecasts.length === 0) return null;
  return (
    <section className="rounded-[18px] border border-line bg-panel p-[22px] shadow-soft-card">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="font-display text-[17px] font-medium tracking-[-0.01em] text-ink">Project scenarios</h3>
        <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.08em] text-ink-tertiary">
          Developer forecast
        </span>
      </div>
      <p className="mb-4 text-[12.5px] text-ink-tertiary">
        Base, downside and upside cases published by the developer. Project-level figures, before financing and
        investor fees — not your personal return, and not a guarantee.
      </p>
      <div className="flex flex-col gap-6">
        {forecasts.map((f, i) => (
          <div key={`${f.projectId}-${i}`}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-ink">{f.projectName}</span>
              <span className="font-mono text-[11px] text-ink-tertiary">
                {f.snapshot.units} units · handover {f.snapshot.handoverLabel} · published{" "}
                {showDate(f.snapshot.publishedAt)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-ink-tertiary">
                    <th className="py-1.5 pr-3 font-medium">Scenario</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Sales value</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Total cost</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Profit</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Profit on cost</th>
                    <th className="py-1.5 text-right font-medium">Project IRR</th>
                  </tr>
                </thead>
                <tbody>
                  {f.snapshot.scenarios.map((s) => (
                    <tr key={s.key} className="border-t border-line-soft">
                      <td className="py-2 pr-3 text-ink">
                        {s.label}
                        {s.key !== "base" && (
                          <span className="ml-2 text-[11px] text-ink-tertiary">
                            price {signed(s.adjust.pricePct)}%, cost {signed(s.adjust.costPct)}%, sales pace{" "}
                            {signed(s.adjust.pacePct)}%{s.adjust.delayMonths ? `, +${s.adjust.delayMonths} mo` : ""}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-ink-secondary">{fmtUsd(s.gdv)}</td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-ink-secondary">{fmtUsd(s.totalCost)}</td>
                      <td className={`py-2 pr-3 text-right font-mono tabular-nums ${s.profit < 0 ? "text-danger" : "text-ink"}`}>
                        {fmtUsd(s.profit)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-ink-secondary">{fmtPct(s.profitOnCost)}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-ink">
                        {s.irr === null ? (s.profit > 0 ? "Self-funded" : "—") : fmtPct(s.irr)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function signed(x: number): string {
  return x > 0 ? `+${x}` : String(x);
}
