/**
 * Dev OS executive dashboard redesign (2026-12, "clean dashboards").
 * Server-renderable SVG/CSS primitives — no hooks, no client JS.
 */
import * as React from "react";
import {
  agingBuckets,
  forecastGeometry,
  type AgingInput,
} from "@/lib/development/server/executive/dashboard-math";

/* ---------------- Cash: history + 30/60/90 forecast (dark hero) ---------------- */

export function CashForecastHero({
  cashOnHand,
  history,
  forecast,
  runway,
  delta,
  children,
}: {
  /** Pre-formatted cash on hand. */
  cashOnHand: string;
  /** Daily cash on hand, oldest → newest, in major units. */
  history: number[];
  /** 30 / 60 / 90-day forecasts: value in major units + formatted label. Missing ones omitted. */
  forecast: { label: string; value: number; text: string }[];
  runway: string;
  delta?: { text: string; tone: "up" | "down" | "flat" } | null;
  children?: React.ReactNode;
}) {
  const w = 700;
  const h = 180;
  const g = forecastGeometry(
    history,
    forecast.map((f) => f.value),
    w,
    h,
    16,
  );
  const lastHist = g.histPoints[g.histPoints.length - 1];
  const hasChart = g.histPoints.length + g.fcPoints.length > 1;
  const negative = forecast.some((f) => f.value < 0);
  return (
    <div
      className="relative overflow-hidden rounded-[var(--r-card-lg,20px)] p-6 text-white"
      style={{ background: "var(--gradient-ink-deep)" }}
    >
      <div
        aria-hidden="true"
        className="absolute rounded-full pointer-events-none"
        style={{ width: 320, height: 320, left: -90, bottom: -170, background: "var(--accent)", filter: "blur(80px)", opacity: 0.5 }}
      />
      <div
        aria-hidden="true"
        className="absolute rounded-full pointer-events-none"
        style={{ width: 220, height: 220, right: -50, top: -100, background: "var(--gold)", filter: "blur(70px)", opacity: 0.45 }}
      />
      <div className="relative flex flex-wrap items-start justify-between gap-5">
        <div>
          <div className="text-[12px] opacity-65">Cash on hand</div>
          <div className="flex items-center gap-3 mt-2">
            <span className="text-[40px] font-medium tracking-[-0.04em] leading-none">{cashOnHand}</span>
            {delta ? (
              <span
                className="text-[11.5px] font-medium rounded-full px-2 py-0.5"
                style={{
                  background: "rgba(255,255,255,0.12)",
                  color: delta.tone === "down" ? "#D9A58C" : delta.tone === "up" ? "#8CE99A" : "#fff",
                }}
              >
                {delta.text} · 30d
              </span>
            ) : null}
          </div>
          <div className="text-[12px] opacity-65 mt-2">Payroll runway {runway}</div>
        </div>
        <dl className="flex gap-6 text-[12px] m-0">
          {forecast.map((f) => (
            <div key={f.label}>
              <dt className="opacity-65">In {f.label}</dt>
              <dd
                className="text-[20px] font-medium m-0 mt-1"
                style={{ color: f.value < 0 ? "#D9A58C" : undefined }}
              >
                {f.text}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="relative mt-6">
        {hasChart ? (
          <>
            <svg
              role="img"
              aria-label={`Cash on hand over the last ${history.length} days, then forecast: ${forecast
                .map((f) => `${f.label} ${f.text}`)
                .join(", ")}${negative ? " — forecast goes negative" : ""}`}
              viewBox={`0 0 ${w} ${h}`}
              preserveAspectRatio="none"
              style={{ width: "100%", height: h, display: "block", overflow: "visible" }}
            >
              <defs>
                <linearGradient id="cfh-f" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#8FA376" stopOpacity="0.38" />
                  <stop offset="1" stopColor="#8FA376" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="cfh-s" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" stopColor="#8FA376" />
                  <stop offset="1" stopColor="#B8862B" />
                </linearGradient>
              </defs>
              {[1, 2, 3].map((k) => (
                <line key={k} x1={0} x2={w} y1={(h * k) / 4} y2={(h * k) / 4} stroke="rgba(255,255,255,0.10)" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
              ))}
              {lastHist && forecast.length ? (
                <line x1={lastHist.x} x2={lastHist.x} y1={0} y2={h} stroke="rgba(255,255,255,0.18)" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
              ) : null}
              {g.zeroY < h - 1 ? (
                <line x1={0} x2={w} y1={g.zeroY} y2={g.zeroY} stroke="rgba(255,168,168,0.55)" vectorEffect="non-scaling-stroke" />
              ) : null}
              {g.histArea ? <path d={g.histArea} fill="url(#cfh-f)" /> : null}
              {g.histLine ? (
                <path d={g.histLine} fill="none" stroke="url(#cfh-s)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              ) : null}
              {g.fcLine ? (
                <path
                  d={g.fcLine}
                  fill="none"
                  stroke={negative ? "#D9A58C" : "#B8862B"}
                  strokeWidth={2}
                  strokeDasharray="6 6"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
            </svg>
            {lastHist ? (
              <span
                aria-hidden="true"
                className="absolute rounded-full"
                style={{
                  left: `calc(${(lastHist.x / w) * 100}% - 5px)`,
                  top: lastHist.y - 5,
                  width: 10,
                  height: 10,
                  background: "#B8862B",
                  boxShadow: "0 0 0 6px rgba(177,151,252,0.25)",
                }}
              />
            ) : null}
            <div className="relative h-4 text-[11px] opacity-50 mt-2">
              {history.length > 1 ? <span className="absolute left-0">{history.length} days ago</span> : null}
              {lastHist && forecast.length ? (
                <span className="absolute -translate-x-1/2" style={{ left: `${(lastHist.x / w) * 100}%` }}>
                  Today
                </span>
              ) : null}
              <span className="absolute right-0">
                {forecast.length ? `+${forecast[forecast.length - 1].label}` : "Today"}
              </span>
            </div>
          </>
        ) : (
          <p className="text-[13px] opacity-65 m-0">
            The trend appears after a few daily snapshots.
          </p>
        )}
      </div>
      {children ? <div className="relative mt-5">{children}</div> : null}
    </div>
  );
}

/* ---------------- Projects health: stacked bar + legend ---------------- */

export function HealthStack({
  onTrack,
  atRisk,
  delayed,
}: {
  onTrack: number;
  atRisk: number;
  delayed: number;
}) {
  const total = onTrack + atRisk + delayed;
  const rows = [
    { label: "On track", n: onTrack, color: "var(--sage)" },
    { label: "At risk", n: atRisk, color: "var(--warning)" },
    { label: "Delayed", n: delayed, color: "var(--danger)" },
  ];
  return (
    <div>
      <div
        role="img"
        aria-label={`Projects: ${onTrack} on track, ${atRisk} at risk, ${delayed} delayed`}
        className="flex h-2.5 rounded-full overflow-hidden gap-[3px] bg-inset"
      >
        {total > 0
          ? rows
              .filter((r) => r.n > 0)
              .map((r) => <div key={r.label} style={{ flex: r.n, background: r.color }} />)
          : null}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-3">
        {rows.map((r) => (
          <div key={r.label}>
            <div className="inline-flex items-center gap-1.5 text-[12px] text-ink-tertiary">
              <span aria-hidden="true" className="w-2 h-2 rounded-[3px]" style={{ background: r.color }} />
              {r.label}
            </div>
            <div className="text-[20px] font-medium leading-none mt-1">{r.n}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Progress bar (capital drawn / budget burn) ---------------- */

export function MeterRow({
  label,
  value,
  pct,
  sub,
}: {
  label: string;
  value: string;
  pct: number;
  sub?: string;
}) {
  const width = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <div>
      <div className="flex justify-between gap-2 text-[13px]">
        <span className="text-ink-tertiary">{label}</span>
        <span className="font-medium">{value}</span>
      </div>
      <div className="h-2 rounded-full bg-inset overflow-hidden mt-2" aria-hidden="true">
        <div
          className="h-full rounded-full"
          style={{ width: `${width}%`, background: "linear-gradient(90deg, var(--accent), var(--gold))" }}
        />
      </div>
      {sub ? <div className="text-[11.5px] text-ink-tertiary mt-1.5">{sub}</div> : null}
    </div>
  );
}

/* ---------------- Receivables aging bars ---------------- */

export function AgingBars({
  aging,
  format,
}: {
  aging: AgingInput;
  format: (minor: number) => string;
}) {
  const buckets = agingBuckets(aging);
  const max = Math.max(1, ...buckets.map((b) => b.minor));
  return (
    <div
      role="img"
      aria-label={`Receivables aging: ${buckets.map((b) => `${b.label} ${format(b.minor)}`).join(", ")}`}
      className="grid grid-cols-2 lg:grid-cols-5 gap-3 items-end"
      style={{ height: 150 }}
    >
      {buckets.map((b) => (
        <div key={b.key} className="flex flex-col items-center gap-1.5 h-full justify-end">
          <span className="text-[10.5px] text-ink-tertiary whitespace-nowrap">{b.minor > 0 ? format(b.minor) : "—"}</span>
          <div
            className="w-full max-w-[44px] rounded-[6px]"
            style={{
              height: Math.max(3, (Math.max(0, b.minor) / max) * 100),
              background: b.late
                ? "linear-gradient(180deg, var(--warning), var(--danger))"
                : "linear-gradient(180deg, var(--gold), var(--accent))",
            }}
          />
          <span className="text-[11px] text-ink-tertiary">{b.label}</span>
        </div>
      ))}
    </div>
  );
}
