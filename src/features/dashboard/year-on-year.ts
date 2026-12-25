/** The last 30 nights against the same nights a year ago. Pure. */

export const YOY_DAYS = 30;

interface Period {
  nights: number;
  usd: number;
}

export interface YearOnYearRow {
  key: "occupancy" | "adr" | "revenue";
  now: number;
  /** Null when last year has nothing to compare with. */
  then: number | null;
  /** Percent, for occupancy points; null without last year's figure. */
  change: number | null;
}

export interface YearOnYear {
  villas: number;
  /** Villas that were already taking guests a year ago. */
  compared: number;
  /** Empty when no villa was taking guests a year ago. */
  rows: YearOnYearRow[];
}

export function yearOnYear(r: { villas: number; compared: number; now: Period; then: Period }): YearOnYear {
  if (r.compared === 0) return { villas: r.villas, compared: 0, rows: [] };
  const occupancy = (p: Period) => Math.round((p.nights / (r.compared * YOY_DAYS)) * 1000) / 10;
  const adr = (p: Period) => (p.nights > 0 ? p.usd / p.nights : 0);
  const percent = (now: number, then: number) => (then > 0 ? Math.round((now / then - 1) * 100) : null);
  const had = r.then.nights > 0;
  return {
    villas: r.villas,
    compared: r.compared,
    rows: [
      { key: "occupancy", now: occupancy(r.now), then: occupancy(r.then), change: Math.round((occupancy(r.now) - occupancy(r.then)) * 10) / 10 },
      { key: "adr", now: adr(r.now), then: had ? adr(r.then) : null, change: r.now.nights > 0 && had ? percent(adr(r.now), adr(r.then)) : null },
      { key: "revenue", now: r.now.usd, then: r.then.usd, change: percent(r.now.usd, r.then.usd) },
    ],
  };
}
