import { Card } from "@/components/dashboard/primitives";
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
    <Card className="p-5">
      <h2 className="m-0 text-[16px] font-medium">Compared with last year</h2>
      <p className="m-0 mt-0.5 text-[12px] text-ink-tertiary">Last 30 nights and the same nights a year ago</p>
      {data === null ? (
        <p className="m-0 mt-4 text-[13px] text-ink-tertiary">Could not load the comparison. Reload the page to try again.</p>
      ) : data.rows.length === 0 ? (
        <p className="m-0 mt-4 text-[13px] text-ink-tertiary">No villa was taking guests here a year ago, so there is nothing to compare yet.</p>
      ) : (
        <>
          <dl className="m-0 mt-4 grid gap-5 grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))]">
            {data.rows.map((row) => {
              const c = change(row);
              return (
                <div key={row.key} className="min-w-0">
                  <dt className="text-[12px] text-ink-tertiary">{LABEL[row.key]}</dt>
                  <dd className="m-0 mt-1">
                    <span className="text-[24px] font-medium leading-tight tracking-[-0.02em]">{show(row, row.now)}</span>{" "}
                    <span className="whitespace-nowrap text-[13px] font-medium" style={{ color: c.tone }}>
                      {c.text}
                    </span>
                    <span className="mt-0.5 block text-[12.5px] text-ink-tertiary">Last year {show(row, row.then)}</span>
                  </dd>
                </div>
              );
            })}
          </dl>
          {data.compared < data.villas && (
            <p className="m-0 mt-4 text-[12.5px] text-ink-tertiary">
              Counts {data.compared} of {data.villas} villas: the ones that already took guests a year ago.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
