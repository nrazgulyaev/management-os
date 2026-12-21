/**
 * Pure helpers for the Sales cabinet portfolio hero (no DB, no React).
 */

export type UnitSaleStatus = "sold" | "reserved" | "available";

/**
 * @deprecated The portfolio now reads the canonical resolver
 * (unit-availability-pure.ts toPortfolioBucket); kept for its unit test.
 *
 * A unit is SOLD once a contract group is fully signed (or beyond).
 * It is RESERVED while a reservation is open or a contract is being
 * prepared/signed. Otherwise it is AVAILABLE.
 */
export function deriveUnitSaleStatus(flags: {
  signed: boolean;
  contractInProgress: boolean;
  reserved: boolean;
}): UnitSaleStatus {
  if (flags.signed) return "sold";
  if (flags.contractInProgress || flags.reserved) return "reserved";
  return "available";
}

/**
 * Fill a sparse YYYY-MM series into the last `months` calendar months
 * ending at `endMonthIso` (inclusive), zero-filling the gaps.
 */
export function fillMonths<T extends { monthIso: string }>(
  rows: T[],
  endMonthIso: string,
  months: number,
  zero: (monthIso: string) => T,
): T[] {
  const [y, m] = endMonthIso.split("-").map(Number);
  const byMonth = new Map(rows.map((r) => [r.monthIso, r]));
  const out: T[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push(byMonth.get(iso) ?? zero(iso));
  }
  return out;
}

/** "2026-12" → "Dec" (UTC, English). */
export function monthShort(monthIso: string): string {
  const [y, m] = monthIso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
    month: "short",
    timeZone: "UTC",
  });
}

/** USD minor units → compact "$1.2M" / "$45K" / "$800". */
export function usdCompact(minor: bigint): string {
  const usd = Number(minor) / 100;
  const abs = Math.abs(usd);
  if (abs >= 1_000_000) return `$${(usd / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`;
  if (abs >= 1_000) return `$${Math.round(usd / 1_000).toLocaleString("en-US")}K`;
  return `$${Math.round(usd).toLocaleString("en-US")}`;
}

/**
 * Line + filled-area SVG paths for a series in a w×h box (max touches `pad`
 * from the top, zero on the bottom edge; one value → flat line).
 */
export function trendPaths(
  values: number[],
  w: number,
  h: number,
  pad = 0,
): { line: string; area: string; points: { x: number; y: number }[] } {
  if (values.length === 0) return { line: "", area: "", points: [] };
  const series = values.length === 1 ? [values[0], values[0]] : values;
  const max = Math.max(...series.map((v) => (Number.isFinite(v) ? v : 0)));
  const usable = Math.max(1, h - pad);
  const step = w / (series.length - 1);
  const r = (n: number) => Math.round(n * 10) / 10;
  const points = series.map((v, i) => {
    const safe = Number.isFinite(v) && v > 0 ? v : 0;
    return { x: r(i * step), y: r(max > 0 ? h - (safe / max) * usable : h) };
  });
  const line = "M" + points.map((p) => `${p.x} ${p.y}`).join(" L");
  return { line, area: `${line} L${w} ${h} L0 ${h} Z`, points };
}
