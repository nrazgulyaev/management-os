import { money, type Totals } from "@/features/payout-matching/pure";

/** Platform total = matched + differences + not matched, to the last unit. */
export function TotalsRow({ currency, totals }: { currency: string; totals: Totals }) {
  const cells = [
    ["Platform total", totals.total, `${totals.lines} lines`],
    ["Matched", totals.matched, "Agrees with the booking"],
    ["Differences", totals.differences, "Booking found, something differs"],
    ["Not matched", totals.unmatched, "No booking yet"],
  ] as const;
  return (
    <dl className="grid grid-cols-2 lg:grid-cols-4 gap-2" aria-label={`Totals in ${currency}`}>
      {cells.map(([label, value, hint]) => (
        <div key={label} className="card card-pad min-w-0">
          <dt className="text-[11px] uppercase tracking-wide text-ink-3">{label}</dt>
          <dd className="mono text-[15px] mt-1 [overflow-wrap:anywhere]">{money(value, currency)}</dd>
          <dd className="text-[11px] text-ink-3">{hint}</dd>
        </div>
      ))}
    </dl>
  );
}
