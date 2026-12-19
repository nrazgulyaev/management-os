/**
 * Pure helpers for the Dev OS executive dashboard redesign (2026-12).
 * No DB, no React — unit-tested in tests/executive-dashboard-math.test.ts.
 */

export interface Pt {
  x: number;
  y: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const finite = (v: number) => (Number.isFinite(v) ? v : 0);

/**
 * Geometry for a "history → forecast" chart in a w×h box. History is drawn
 * as a filled area, the forecast as a dashed continuation from the last
 * history point. The scale is SIGNED: negative values dip below a zero line
 * (cash forecasts can go negative), and the zero line is returned so the
 * chart can draw it.
 */
export function forecastGeometry(
  history: number[],
  forecast: number[],
  w: number,
  h: number,
  pad = 0,
  /** Share of the width given to history when both parts exist (0–1). */
  histShare = 0.62,
): {
  histLine: string;
  histArea: string;
  fcLine: string;
  zeroY: number;
  histPoints: Pt[];
  fcPoints: Pt[];
} {
  const hist = history.map(finite);
  const fc = forecast.map(finite);
  const all = [...hist, ...fc];
  if (all.length === 0) {
    return { histLine: "", histArea: "", fcLine: "", zeroY: h, histPoints: [], fcPoints: [] };
  }
  const max = Math.max(0, ...all);
  const min = Math.min(0, ...all);
  const span = max - min || 1;
  const top = pad;
  const bottom = h - (min < 0 ? pad : 0);
  const y = (v: number) => r1(bottom - ((v - min) / span) * (bottom - top));
  // x: history spread over [0, split], forecast evenly over (split, w].
  // With only one part, it spans the full width.
  const split = hist.length === 0 ? 0 : fc.length === 0 ? w : w * histShare;
  const xHist = (i: number) =>
    hist.length > 1 ? (i / (hist.length - 1)) * split : fc.length ? split : w / 2;
  const xFc = (j: number) =>
    hist.length === 0
      ? fc.length > 1
        ? (j / (fc.length - 1)) * w
        : w / 2
      : split + ((j + 1) / fc.length) * (w - split);
  const pts = all.map((v, i) => ({
    x: r1(i < hist.length ? xHist(i) : xFc(i - hist.length)),
    y: y(v),
  }));
  const histPoints = pts.slice(0, hist.length);
  // The forecast segment starts at the last history point so the dash joins.
  const fcPoints = hist.length > 0 ? pts.slice(hist.length - 1) : pts;
  const zeroY = y(0);
  const path = (p: Pt[]) => (p.length ? "M" + p.map((q) => `${q.x} ${q.y}`).join(" L") : "");
  const histLine = path(histPoints);
  const histArea =
    histPoints.length > 1
      ? `${histLine} L${histPoints[histPoints.length - 1].x} ${zeroY} L${histPoints[0].x} ${zeroY} Z`
      : "";
  return {
    histLine,
    histArea,
    fcLine: fc.length ? path(fcPoints) : "",
    zeroY,
    histPoints,
    fcPoints: fc.length ? fcPoints.slice(hist.length > 0 ? 1 : 0) : [],
  };
}

/**
 * Change across a window (oldest → newest) as a chip. Null when there is
 * nothing to compare or the base is ≤ 0 (a % of zero/negative is noise).
 */
export function windowDelta(
  values: number[],
): { text: string; tone: "up" | "down" | "flat" } | null {
  if (values.length < 2) return null;
  const first = values[0];
  const last = values[values.length - 1];
  if (!Number.isFinite(first) || !Number.isFinite(last) || first <= 0) return null;
  const pct = ((last - first) / first) * 100;
  const rounded = Math.round(pct);
  if (rounded === 0) return { text: "0%", tone: "flat" };
  return { text: `${rounded > 0 ? "+" : ""}${rounded}%`, tone: rounded > 0 ? "up" : "down" };
}

export interface AgingInput {
  current?: number;
  days_1_30?: number;
  days_31_60?: number;
  days_61_90?: number;
  days_over_90?: number;
}

/** All five receivables-aging buckets in order, with a share of the total. */
export function agingBuckets(a: AgingInput): {
  key: string;
  label: string;
  minor: number;
  pct: number;
  late: boolean;
}[] {
  const rows = [
    { key: "current", label: "Current", minor: finite(a.current ?? 0), late: false },
    { key: "d30", label: "1–30d", minor: finite(a.days_1_30 ?? 0), late: false },
    { key: "d60", label: "31–60d", minor: finite(a.days_31_60 ?? 0), late: true },
    { key: "d90", label: "61–90d", minor: finite(a.days_61_90 ?? 0), late: true },
    { key: "d90p", label: ">90d", minor: finite(a.days_over_90 ?? 0), late: true },
  ];
  const total = rows.reduce((s, r) => s + Math.max(0, r.minor), 0);
  return rows.map((r) => ({
    ...r,
    pct: total > 0 ? Math.round((Math.max(0, r.minor) / total) * 100) : 0,
  }));
}
