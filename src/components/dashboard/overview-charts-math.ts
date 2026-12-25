/**
 * Pure geometry + classification helpers for the overview charts
 * (overview-charts.tsx). Kept free of React so they unit-test cleanly.
 */

export interface ChartPoint {
  x: number;
  y: number;
}

/**
 * Line + filled-area SVG paths for a series in a w×h box.
 * The max value touches `pad` from the top; zero sits on the bottom edge.
 * A single value renders as a flat line across the box. Empty → empty paths.
 */
export function areaPaths(
  values: number[],
  w: number,
  h: number,
  pad = 0,
): { line: string; area: string; points: ChartPoint[] } {
  if (values.length === 0) return { line: "", area: "", points: [] };
  const series = values.length === 1 ? [values[0], values[0]] : values;
  const max = Math.max(...series.map((v) => (Number.isFinite(v) ? v : 0)));
  const usable = Math.max(1, h - pad);
  const step = w / (series.length - 1);
  const points = series.map((v, i) => {
    const safe = Number.isFinite(v) && v > 0 ? v : 0;
    const y = max > 0 ? h - (safe / max) * usable : h;
    return { x: round(i * step), y: round(y) };
  });
  const line = "M" + points.map((p) => `${p.x} ${p.y}`).join(" L");
  const area = `${line} L${w} ${h} L0 ${h} Z`;
  return { line, area, points };
}

/** A curve through every point that never rises above or falls below its two neighbours. */
export function smoothPath(points: ChartPoint[]): string {
  if (points.length === 0) return "";
  return points.slice(1).reduce((d, p, i) => {
    const from = points[i];
    const mid = round((from.x + p.x) / 2);
    return `${d} C${mid} ${round(from.y)} ${mid} ${round(p.y)} ${round(p.x)} ${round(p.y)}`;
  }, `M${round(points[0].x)} ${round(points[0].y)}`);
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

export type NightCellKind = "confirmed" | "hold" | "owner" | "conflict" | "free";

/**
 * What occupies the night that starts on `dayIso` (YYYY-MM-DD)?
 * A block covers nights [checkIn, checkOut) — the check-out day itself is
 * free. If blocks overlap, a double booking wins over a confirmed booking,
 * which wins over an owner stay, which wins over a hold.
 */
export function nightCellKind(
  blocks: { kind: Exclude<NightCellKind, "free">; checkIn: string; checkOut: string }[],
  dayIso: string,
): NightCellKind {
  let best: NightCellKind = "free";
  const rank: Record<NightCellKind, number> = { free: 0, hold: 1, owner: 2, confirmed: 3, conflict: 4 };
  for (const b of blocks) {
    if (b.checkIn <= dayIso && dayIso < b.checkOut && rank[b.kind] > rank[best]) {
      best = b.kind;
    }
  }
  return best;
}

/**
 * Month-over-month change of the last two values, as a rounded percent.
 * Null when there is no previous value or it is zero (no meaningful %).
 */
export function lastChangePct(values: number[]): number | null {
  if (values.length < 2) return null;
  const prev = values[values.length - 2];
  const cur = values[values.length - 1];
  if (!Number.isFinite(prev) || !Number.isFinite(cur) || prev <= 0) return null;
  return Math.round(((cur - prev) / prev) * 100);
}
