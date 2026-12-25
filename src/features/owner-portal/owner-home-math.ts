/**
 * Pure helpers for the owner-portal home redesign (2026-12).
 * No DB, no React — unit-tested in tests/owner-home-math.test.ts.
 */

export interface MonthlyNetPoint {
  /** YYYY-MM */
  monthIso: string;
  /** "Jan" … "Dec" */
  label: string;
  netUsd: number;
  /** The owner's share of bookings that no statement covers yet, before costs. */
  bookedUsd?: number;
}

export interface BookedVillaMonth {
  villaCode: string | null;
  /** YYYY-MM of check-in: a statement counts a stay in that month. */
  monthIso: string;
  netUsd: number;
}

function shiftMonth(monthIso: string, by: number): string {
  const [y, m] = monthIso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Months whose bookings may still wait for a statement: the last one, this one and `ahead` more. */
export function bookedWindow(nowMonthIso: string, ahead = 3): string[] {
  return Array.from({ length: ahead + 2 }, (_, i) => shiftMonth(nowMonthIso, i - 1));
}

/**
 * Adds booked money to the statement months. A villa's month that already has a
 * statement is final, so its bookings are left out.
 */
export function withBooked(
  series: MonthlyNetPoint[],
  booked: BookedVillaMonth[],
  statements: { periodMonth: string | null; villaCode: string | null }[],
  nowMonthIso: string,
  ahead = 3,
): MonthlyNetPoint[] {
  const done = new Set(statements.map((s) => `${s.villaCode}|${s.periodMonth?.slice(0, 7)}`));
  const open = new Set(bookedWindow(nowMonthIso, ahead));
  const sums = new Map<string, number>();
  for (const b of booked) {
    if (!open.has(b.monthIso) || done.has(`${b.villaCode}|${b.monthIso}`) || !(b.netUsd > 0)) continue;
    sums.set(b.monthIso, (sums.get(b.monthIso) ?? 0) + b.netUsd);
  }
  if (sums.size === 0) return series;
  const later = monthlyNetSeries([], shiftMonth(nowMonthIso, ahead), ahead);
  return [...series, ...later].map((p) => {
    const sum = sums.get(p.monthIso);
    return sum ? { ...p, bookedUsd: Math.round(sum * 100) / 100 } : p;
  });
}

/**
 * Sum statement net-to-owner per calendar month (a multi-villa owner has
 * one statement per villa per month) for the last `months` months ending
 * at `endMonthIso` (inclusive). Missing months are zero.
 * `periodMonth` may be "YYYY-MM" or a "YYYY-MM-DD" date.
 */
export function monthlyNetSeries(
  statements: { periodMonth: string | null; netUsd: number }[],
  endMonthIso: string,
  months = 12,
): MonthlyNetPoint[] {
  const sums = new Map<string, number>();
  for (const s of statements) {
    if (!s.periodMonth || !Number.isFinite(s.netUsd)) continue;
    const key = s.periodMonth.slice(0, 7);
    sums.set(key, (sums.get(key) ?? 0) + s.netUsd);
  }
  const [y, m] = endMonthIso.split("-").map(Number);
  const out: MonthlyNetPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push({
      monthIso: iso,
      label: d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }),
      netUsd: Math.round((sums.get(iso) ?? 0) * 100) / 100,
    });
  }
  return out;
}

/** Compact USD from major units: $1.25M / $12.4K / $800. */
export function usdCompactMajor(usd: number): string {
  const abs = Math.abs(usd);
  const sign = usd < 0 ? "−" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${Math.round(abs)}`;
}
