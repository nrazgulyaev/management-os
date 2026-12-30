import { addMonths, monthName, readMonth } from "@/features/finance/month-pure";

/** `from` and `to` are days; `to` is the first day after the period. */
export interface Period {
  kind: "month" | "quarter" | "year";
  from: string;
  to: string;
  /** Last month of the period. */
  last: string;
  name: string;
  /** For links and file names. */
  key: string;
}
const LENGTH = { month: 1, quarter: 3, year: 12 } as const;

/** "2026-11", "2026-q4" or "2026"; anything else is `fallback`, a month. */
export function readPeriod(value: string | undefined, fallback: string): Period {
  const quarter = value?.match(/^(20\d{2})-q([1-4])$/);
  const kind = quarter ? "quarter" : /^20\d{2}$/.test(value ?? "") ? "year" : "month";
  const start = quarter ? `${quarter[1]}-${String((Number(quarter[2]) - 1) * 3 + 1).padStart(2, "0")}` : kind === "year" ? `${value}-01` : readMonth(value, fallback);
  return periodAt(kind, start);
}

/** The period of this kind that holds the month. */
export function periodAt(kind: Period["kind"], month: string): Period {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const n = LENGTH[kind];
  const first = `${y}-${String(Math.floor((m - 1) / n) * n + 1).padStart(2, "0")}`;
  const q = Math.ceil(m / 3);
  return {
    kind,
    from: `${first}-01`,
    to: `${addMonths(first, n)}-01`,
    last: addMonths(first, n - 1),
    name: kind === "year" ? String(y) : kind === "quarter" ? `Quarter ${q}, ${y}` : monthName(first),
    key: kind === "year" ? String(y) : kind === "quarter" ? `${y}-q${q}` : first,
  };
}

export const movePeriod = (p: Period, n: number) => periodAt(p.kind, addMonths(p.from.slice(0, 7), n * LENGTH[p.kind]));
