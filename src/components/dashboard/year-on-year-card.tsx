import { BOOKING_FX_USD_TO_IDR } from "@/lib/money/booking-gross-usd";
import type { YearOnYear, YearOnYearRow } from "@/features/dashboard/year-on-year";

const LABEL: Record<YearOnYearRow["key"], string> = { occupancy: "Occupancy", adr: "Average night", revenue: "Revenue" };

function idr(usd: number): string {
  const v = usd * BOOKING_FX_USD_TO_IDR;
  if (v >= 1e9) return `IDR ${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `IDR ${(v / 1e6).toFixed(1)}M`;
  return `IDR ${Math.round(v / 1e3)}K`;
}

function change(row: YearOnYearRow) {
  if (row.change === null) return { text: "nothing to compare", tone: "var(--ink-tertiary)" };
  const unit = row.key === "occupancy" ? " points" : "%";
  if (row.change === 0) return { text: "no change", tone: "var(--ink-tertiary)" };
  return { text: `${row.change > 0 ? "+" : "−"}${Math.abs(row.change)}${unit}`, tone: row.change > 0 ? "var(--success)" : "var(--danger)" };
}

export function YearOnYearCard({ data }: { data: YearOnYear | null }) {
  const show = (row: YearOnYearRow, v: number | null) => (v === null ? "—" : row.key === "occupancy" ? `${v}%` : idr(v));
  return (
    <section className="soft-card h-full">
      <div className="soft-head">
        <div>
          <h2>Compared with <em>last year</em></h2>
          <p>Last 30 nights and the same nights a year ago</p>
        </div>
      </div>
      {data === null ? (
        <p className="soft-none">Could not load the comparison. Reload the page to try again.</p>
      ) : data.rows.length === 0 ? (
        <p className="soft-none">No villa was taking guests here a year ago, so there is nothing to compare yet.</p>
      ) : (
        <>
          <dl className="yoy">
            {data.rows.map((row) => {
              const c = change(row);
              const max = Math.max(row.now ?? 0, row.then ?? 0) || 1;
              return (
                <div key={row.key}>
                  <dt>{LABEL[row.key]}</dt>
                  <dd>
                    <span className="v">{show(row, row.now)}</span>
                    <span className="c" style={{ color: c.tone }}>{c.text}</span>
                    <span className="bars" aria-hidden>
                      <i style={{ width: `${((row.now ?? 0) / max) * 100}%` }} />
                      <i style={{ width: `${((row.then ?? 0) / max) * 100}%` }} />
                    </span>
                    <span className="was">Last year {show(row, row.then)}</span>
                  </dd>
                </div>
              );
            })}
          </dl>
          {data.compared < data.villas && (
            <p className="m-0 mt-auto pt-4 text-[13px] text-ink-tertiary">
              Counts {data.compared} of {data.villas} villas: the ones that already took guests a year ago.
            </p>
          )}
        </>
      )}
    </section>
  );
}
