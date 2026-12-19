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
