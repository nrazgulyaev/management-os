/**
 * Overview redesign (2026-12, "clean dashboards") — small SVG chart
 * primitives for the Management OS overview. Server-renderable (no hooks,
 * no client JS): every shape is computed from props at render time.
 *
 * Colours come from theme tokens (--accent / --gold / --sage …) so the
 * charts follow theme-v2.css.
 */
import { humanize, showDate } from "@/lib/display";
import * as React from "react";
import type { CalendarVillaRow } from "@/features/bookings/bookings-cabinet-queries";
import {
  areaPaths,
  nightCellKind,
  type NightCellKind,
} from "@/components/dashboard/overview-charts-math";

/* ---------------- KPI tile with optional sparkline ---------------- */

export function KpiTile({
  label,
  value,
  sub,
  delta,
  spark,
  sparkLabel,
}: {
  label: string;
  value: string;
  sub?: string;
  /** Pre-formatted change, e.g. "+12%"; tone decides the chip colour. */
  delta?: { text: string; tone: "up" | "down" | "flat" } | null;
  spark?: number[];
  sparkLabel?: string;
}) {
  const chip =
    delta?.tone === "up"
      ? { background: "var(--success-weak)", color: "var(--success)" }
      : delta?.tone === "down"
        ? { background: "var(--danger-weak)", color: "var(--danger)" }
        : { background: "var(--inset)", color: "var(--ink-tertiary)" };
  return (
    <div className="kpi" style={{ padding: "16px 18px" }}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-[12px] text-ink-tertiary">{label}</div>
        {delta ? (
          <span
            className="text-[11.5px] font-medium rounded-full px-2 py-0.5 whitespace-nowrap"
            style={chip}
          >
            {delta.text}
          </span>
        ) : null}
      </div>
      <div className="flex items-end justify-between gap-3 mt-2.5">
        <div className="text-[26px] font-medium tracking-[-0.03em] leading-none">{value}</div>
        {spark && spark.length > 1 ? (
          <Sparkline values={spark} label={sparkLabel ?? `${label} trend`} />
        ) : null}
      </div>
      {sub ? <div className="text-[11.5px] text-ink-tertiary mt-2">{sub}</div> : null}
    </div>
  );
}

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const w = 96;
  const h = 30;
  const { line } = areaPaths(values, w, h, 3);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${w} ${h}`} width={w} height={h} className="shrink-0">
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ---------------- Area trend (hero chart) ---------------- */

export function AreaTrend({
  values,
  labels,
  lastValueLabel,
  ariaLabel,
  height = 200,
  id,
}: {
  /** Unique per page — namespaces the SVG gradient ids. */
  id: string;
  values: number[];
  labels: string[];
  /** Formatted value shown in the tooltip on the last point. */
  lastValueLabel: string;
  ariaLabel: string;
  height?: number;
}) {
  const w = 700;
  const h = height;
  const pad = 14;
  const { line, area, points } = areaPaths(values, w, h, pad);
  const last = points[points.length - 1];
  const gid = `at-${id}`;
  return (
    <div className="relative">
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        style={{ width: "100%", height: h, display: "block", overflow: "visible" }}
      >
        <defs>
          <linearGradient id={`${gid}f`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.26" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${gid}s`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--gold)" />
          </linearGradient>
        </defs>
        {[1, 2, 3].map((g) => (
          <line
            key={g}
            x1={0}
            x2={w}
            y1={(h * g) / 4}
            y2={(h * g) / 4}
            stroke="var(--line-soft)"
            strokeDasharray="3 5"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <path d={area} fill={`url(#${gid}f)`} />
        <path
          d={line}
          fill="none"
          stroke={`url(#${gid}s)`}
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        {last ? (
          <line
            x1={last.x}
            x2={last.x}
            y1={last.y}
            y2={h}
            stroke="var(--gold)"
            strokeDasharray="2 4"
            opacity={0.6}
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
      </svg>
      {last ? (
        <>
          <span
            aria-hidden="true"
            className="absolute rounded-full"
            style={{
              left: `calc(${(last.x / w) * 100}% - 5px)`,
              top: last.y - 5,
              width: 10,
              height: 10,
              background: "var(--gold)",
              boxShadow: "0 0 0 6px color-mix(in srgb, var(--gold) 20%, transparent)",
            }}
          />
          <span
            className="absolute rounded-[10px] px-2.5 py-1.5 text-[12px] whitespace-nowrap"
            style={{
              // Sits to the left of the end-point dot so it never covers it.
              right: 18,
              top: Math.max(0, last.y - 22),
              background: "var(--ink)",
              color: "var(--inverted-fg, #fff)",
              boxShadow: "0 10px 24px rgba(15,18,34,0.25)",
            }}
          >
            <span className="block opacity-70">{labels[labels.length - 1]}</span>
            <span className="block font-semibold">{lastValueLabel}</span>
          </span>
        </>
      ) : null}
      <div className="flex justify-between text-[11px] text-ink-tertiary mt-2">
        {labels.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Ring gauge ---------------- */

export function Ring({
  pct,
  size = 132,
  stroke = 14,
  ariaLabel,
  children,
  id,
}: {
  /** Unique per page — namespaces the SVG gradient id. */
  id: string;
  pct: number;
  size?: number;
  stroke?: number;
  ariaLabel: string;
  children?: React.ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const gid = `ring-${id}`;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        style={{ transform: "rotate(-90deg)" }}
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--gold)" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--inset)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#${gid})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(c * clamped) / 100} ${c}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}

/* ---------------- Channel split bar ---------------- */

const SPLIT_COLORS = ["var(--accent)", "var(--gold)", "var(--sage)", "var(--data-terracotta)", "var(--data-stone)"];

export function ChannelSplit({ rows }: { rows: { channel: string; pctShare: number }[] }) {
  if (rows.length === 0) return null;
  return (
    <div>
      <div className="flex flex-col gap-2.5 text-[13px]">
        {rows.map((r, i) => (
          <div key={r.channel} className="flex justify-between gap-2">
            <span className="inline-flex items-center gap-2 min-w-0">
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-[3px] shrink-0"
                style={{ background: SPLIT_COLORS[i % SPLIT_COLORS.length] }}
              />
              <span className="truncate">{humanize(r.channel)}</span>
            </span>
            <span className="font-medium">{r.pctShare}%</span>
          </div>
        ))}
      </div>
      <div
        role="img"
        aria-label={`Revenue split: ${rows.map((r) => `${r.channel} ${r.pctShare}%`).join(", ")}`}
        className="flex h-2.5 rounded-full overflow-hidden gap-[3px] mt-4"
      >
        {rows.map((r, i) => (
          <div
            key={r.channel}
            style={{ flex: Math.max(r.pctShare, 1), background: SPLIT_COLORS[i % SPLIT_COLORS.length] }}
          />
        ))}
      </div>
    </div>
  );
}

/* ---------------- Next-N-nights heat grid ---------------- */

const CELL: Record<NightCellKind, string> = {
  confirmed: "var(--accent)",
  hold: "var(--accent-soft)",
  owner: "var(--gold)",
  conflict: "var(--danger)",
  free: "var(--inset)",
};

export function NightsGrid({
  timeline,
  startIso,
  nights = 14,
  maxVillas = 8,
}: {
  timeline: CalendarVillaRow[];
  startIso: string;
  nights?: number;
  maxVillas?: number;
}) {
  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  const days = Array.from({ length: nights }, (_, i) => {
    const d = new Date(startMs + i * 86_400_000);
    return { iso: d.toISOString().slice(0, 10), day: d.getUTCDate() };
  });
  const rows = timeline.slice(0, maxVillas);
  let booked = 0;
  const total = rows.length * nights;
  const cells = rows.map((v) =>
    days.map((d) => {
      const k = nightCellKind(v.blocks, d.iso);
      if (k === "confirmed" || k === "owner" || k === "conflict") booked += 1;
      return k;
    }),
  );
  const pct = total > 0 ? Math.round((booked / total) * 100) : 0;
  return (
    <div
      role="img"
      aria-label={`Booked nights for ${rows.length} villas over the next ${nights} nights: ${pct}% booked`}
      className="grid gap-1 text-[11px] text-ink-tertiary"
      style={{ gridTemplateColumns: `84px repeat(${nights}, minmax(0, 1fr))` }}
    >
      <div />
      {days.map((d) => (
        <div key={d.iso} className="text-center">
          {showDate(d.day)}
        </div>
      ))}
      {rows.map((v, ri) => (
        <React.Fragment key={v.villaId}>
          <div className="text-[12px] text-ink-secondary flex items-center truncate">{v.villaCode}</div>
          {cells[ri].map((k, ci) => (
            <div
              key={days[ci].iso}
              className="h-[26px] rounded-[6px] flex items-center justify-center font-bold text-ink-inverse"
              style={{ background: CELL[k] }}
              title={k === "conflict" ? "Double booking" : undefined}
            >
              {k === "conflict" ? "!" : null}
            </div>
          ))}
        </React.Fragment>
      ))}
    </div>
  );
}

export const NIGHT_LEGEND: { kind: NightCellKind; label: string }[] = [
  { kind: "confirmed", label: "Booked" },
  { kind: "hold", label: "Hold" },
  { kind: "owner", label: "Owner stay" },
  { kind: "conflict", label: "! Double booking" },
  { kind: "free", label: "Free" },
];

export function NightLegend() {
  return (
    <div className="flex flex-wrap gap-3 text-[12px] text-ink-tertiary">
      {NIGHT_LEGEND.map((l) => (
        <span key={l.kind} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="w-2.5 h-2.5 rounded-[3px]" style={{ background: CELL[l.kind] }} />
          {l.label}
        </span>
      ))}
    </div>
  );
}
