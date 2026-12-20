"use client";

import { useState } from "react";
import {
  computeInstalments,
  formatUsdMinor,
  type SchemeMilestoneInput,
} from "@/lib/development/sales/unit-board-pure";

/** Payment-plan switcher: re-prices every instalment for the chosen plan. */
export function OfferSchemes({
  priceUsdMinor,
  schemes,
}: {
  priceUsdMinor: number;
  schemes: Array<{ id: string; name: string; description: string | null; milestones: SchemeMilestoneInput[] }>;
}) {
  const [active, setActive] = useState(schemes[0]?.id);
  const scheme = schemes.find((s) => s.id === active) ?? schemes[0];
  if (!scheme) return null;
  const { rows, totalPercent, totalMinor } = computeInstalments(priceUsdMinor, scheme.milestones);

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold text-ink">Payment plan</h2>
      {schemes.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="tablist">
          {schemes.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={s.id === scheme.id}
              onClick={() => setActive(s.id)}
              className={`px-3.5 py-1.5 rounded-full text-sm border transition-colors ${
                s.id === scheme.id ? "bg-ink text-ink-inverse border-ink" : "border-line-soft text-ink-2 hover:border-ink"
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      ) : (
        <div className="text-sm text-ink-2">{scheme.name}</div>
      )}
      {scheme.description ? <p className="text-sm text-ink-3">{scheme.description}</p> : null}
      <div className="rounded-xl border border-line-soft overflow-hidden bg-surface">
        <table className="w-full text-sm">
          <thead className="bg-muted text-ink-3 text-xs uppercase tracking-wide">
            <tr>
              <th className="text-left px-4 py-2.5 font-medium">Payment</th>
              <th className="text-left px-4 py-2.5 font-medium hidden sm:table-cell">When</th>
              <th className="text-right px-4 py-2.5 font-medium">%</th>
              <th className="text-right px-4 py-2.5 font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sequence} className="border-t border-line-soft">
                <td className="px-4 py-3 text-ink">
                  {r.name}
                  <div className="text-xs text-ink-3 sm:hidden">{r.when}</div>
                </td>
                <td className="px-4 py-3 text-ink-2 hidden sm:table-cell">{r.when}</td>
                <td className="px-4 py-3 text-right tabular-nums text-ink-2">{r.percent}%</td>
                <td className="px-4 py-3 text-right tabular-nums text-ink font-medium">{formatUsdMinor(r.amountMinor)}</td>
              </tr>
            ))}
            <tr className="border-t border-line-soft bg-muted/50">
              <td className="px-4 py-3 font-medium text-ink" colSpan={2}>
                Total
              </td>
              <td className="px-4 py-3 text-right tabular-nums text-ink-2 sm:table-cell">{totalPercent}%</td>
              <td className="px-4 py-3 text-right tabular-nums font-semibold text-ink">{formatUsdMinor(totalMinor)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {Math.abs(totalPercent - 100) > 0.001 ? (
        <p className="text-xs text-ink-3">This plan collects {totalPercent}% of the price; the rest is settled as agreed in the contract.</p>
      ) : null}
    </section>
  );
}
