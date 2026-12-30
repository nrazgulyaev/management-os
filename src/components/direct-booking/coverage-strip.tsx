import { dayHeader } from "@/features/direct-booking/detail-pure";
import type { CoverageRow } from "@/features/direct-booking/direct-booking-detail";

/** Which part of the calendar closes each night of the stay: a line for each of them. */
export function CoverageStrip({ nights, rows }: { nights: string[]; rows: CoverageRow[] }) {
  if (nights.length === 0) return null;
  return (
    <div className="night-lines" role="region" aria-label="Nights of the stay" tabIndex={0}>
      <table style={{ minWidth: 150 + nights.length * 46 }}>
        <thead>
          <tr>
            <td />
            {nights.map((n) => {
              const h = dayHeader(n);
              return (
                <th key={n} scope="col">
                  <small>{h.dow}</small>
                  {Number(h.dn)}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.sourceType}-${row.label}`} data-other={!row.isDirect || undefined}>
              <th scope="row">{row.isDirect ? "This guest" : row.label}</th>
              {row.nights.map((on, i) => (
                <td key={nights[i]}>
                  {on && (
                    <i>
                      <span className="sr-only">closed</span>
                    </i>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
