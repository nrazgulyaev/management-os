/**
 * Pure helpers for the investor-portal overview redesign (2026-12).
 * No DB, no React — unit-tested in tests/investor-home-math.test.ts.
 */

/** Compact USD from minor units: $1.25M / $450K / $800. */
export function usdShort(minor: bigint): string {
  const v = Number(minor) / 100;
  const abs = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000).toLocaleString("en-US")}K`;
  return `${sign}$${Math.round(abs).toLocaleString("en-US")}`;
}

/** Committed vs drawn: % drawn (0–100) and what is still undrawn (≥ 0). */
export function capitalSplit(
  committed: bigint,
  drawn: bigint,
): { drawnPct: number; undrawn: bigint } {
  if (committed <= 0n) return { drawnPct: 0, undrawn: 0n };
  const pct = (Number(drawn) / Number(committed)) * 100;
  return {
    drawnPct: Math.max(0, Math.min(100, pct)),
    undrawn: drawn >= committed ? 0n : committed - drawn,
  };
}

/**
 * Budget bar for one project: spent (actual) + open orders (committed)
 * as shares of the budget, plus whether they already exceed it. When
 * spend+orders exceed the budget the bar is scaled to that total so the
 * overrun is still visible.
 */
export function costBar(t: {
  budgeted: bigint;
  committed: bigint;
  actual: bigint;
}): {
  actualPct: number;
  committedPct: number;
  usedPct: number;
  overBudget: boolean;
  remaining: bigint;
} {
  const budget = Number(t.budgeted);
  const actual = Math.max(0, Number(t.actual));
  const committed = Math.max(0, Number(t.committed));
  const used = actual + committed;
  const scale = Math.max(budget, used);
  if (scale <= 0) {
    return { actualPct: 0, committedPct: 0, usedPct: 0, overBudget: false, remaining: 0n };
  }
  return {
    actualPct: (actual / scale) * 100,
    committedPct: (committed / scale) * 100,
    usedPct: budget > 0 ? Math.round((used / budget) * 100) : 0,
    overBudget: budget > 0 && used > budget,
    remaining: t.budgeted - t.actual - t.committed,
  };
}

/** "+4.2%" between the last two values of a series; null with fewer than two. */
export function lastChangePct(values: bigint[]): number | null {
  if (values.length < 2) return null;
  const prev = Number(values[values.length - 2]);
  if (prev <= 0) return null;
  return ((Number(values[values.length - 1]) - prev) / prev) * 100;
}

/**
 * Payouts split into what the investor already has and what is only announced.
 * Declared and executing payouts are never counted as received money.
 */
export function splitPayouts<T extends { status: string; effectiveDate: string; shareUsdMinor: bigint }>(
  dists: T[],
  year: number,
): { received: T[]; upcoming: T[]; receivedThisYear: bigint } {
  const received = dists.filter((d) => d.status === "completed");
  return {
    received,
    upcoming: dists
      .filter((d) => d.status === "declared" || d.status === "executing")
      .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)),
    receivedThisYear: received
      .filter((d) => d.effectiveDate.startsWith(String(year)))
      .reduce((s, d) => s + d.shareUsdMinor, 0n),
  };
}
