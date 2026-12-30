"use client";

import * as React from "react";
import type { CurveNight } from "@/features/price-autopilot/view";

const H = 270;
const PAD = { l: 58, r: 10, t: 16, b: 30 };

const short = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const long = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const plain = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M` : Math.round(v).toLocaleString("en-US"));

/** Three months of one villa: the price by the rules, the price with scenarios, competitors, and taken nights behind. */
export function PriceCurve({ nights, currency }: { nights: CurveNight[]; currency: string }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [W, setW] = React.useState(900);
  const [at, setAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    const watch = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e!.contentRect.width))));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const values = nights.flatMap((n) => [n.rule, n.price, ...(n.market === null ? [] : [n.market])]).filter((v) => v > 0);
  const top = Math.max(...values) * 1.06;
  const low = Math.min(...values) * 0.9;
  const step = (W - PAD.l - PAD.r) / Math.max(1, nights.length);
  const x = (i: number) => PAD.l + step * (i + 0.5);
  const y = (v: number) => PAD.t + (1 - (v - low) / (top - low || 1)) * (H - PAD.t - PAD.b);
  const line = (pick: (n: CurveNight) => number | null) => {
    let d = "";
    let pen = false;
    nights.forEach((n, i) => {
      const v = pick(n);
      if (v === null) return void (pen = false);
      // Half a step flat on each side: a night has one price, not a slope.
      d += `${pen ? "L" : "M"}${(x(i) - step / 2).toFixed(1)} ${y(v).toFixed(1)}H${(x(i) + step / 2).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const runs: { from: number; to: number }[] = [];
  nights.forEach((n, i) => {
    if (!n.taken) return;
    const last = runs[runs.length - 1];
    if (last && last.to === i) last.to = i + 1;
    else runs.push({ from: i, to: i + 1 });
  });
  const ticks = [low + (top - low) * 0.12, (low + top) / 2, top - (top - low) * 0.1];
  const every = Math.ceil(nights.length / Math.max(3, Math.floor(W / 120)));
  const n = at === null ? null : nights[at]!;
  const point = (clientX: number) => {
    const left = box.current!.getBoundingClientRect().left;
    setAt(Math.min(nights.length - 1, Math.max(0, Math.floor((clientX - left - PAD.l) / step))));
  };

  return (
    <div
      ref={box}
      className="ap-curve"
      tabIndex={0}
      role="group"
      aria-label={`Prices of the next ${nights.length} nights. Use the arrow keys to read them night by night.`}
      onPointerMove={(e) => point(e.clientX)}
      onPointerDown={(e) => point(e.clientX)}
      onPointerLeave={() => setAt(null)}
      onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        setAt((i) => Math.min(nights.length - 1, Math.max(0, i === null ? 0 : i + by)));
      }}
    >
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
        {runs.map((r) => (
          <rect key={r.from} className="taken" x={PAD.l + r.from * step} y={PAD.t} width={(r.to - r.from) * step} height={H - PAD.t - PAD.b} rx={Math.min(8, step)} />
        ))}
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
            <text x={PAD.l - 10} y={y(t) + 4} textAnchor="end">
              {plain(t)}
            </text>
          </g>
        ))}
        {nights.map((night, i) =>
          i % every === 0 && x(i) < W - 30 ? (
            <text key={night.date} x={x(i)} y={H - 8} textAnchor="middle">
              {i === 0 ? "Tonight" : short(night.date)}
            </text>
          ) : null,
        )}
        <path className="market" d={line((night) => night.market)} />
        <path className="rule" d={line((night) => night.rule)} />
        <path className="price" d={line((night) => night.price)} />
        {n && <line className="hair" x1={x(at!)} x2={x(at!)} y1={PAD.t} y2={H - PAD.b} />}
        {n && <circle cx={x(at!)} cy={y(n.price)} r={5} />}
      </svg>
      {n && (
        <div className="ap-tip" role="status" style={x(at!) > W / 2 ? { right: W - x(at!) + 14 } : { left: x(at!) + 14 }}>
          <span>{long(n.date)}</span>
          <b>
            {currency} {plain(n.price)}
          </b>
          {n.taken ? <p>Taken</p> : n.typed ? <p>Set by hand, the autopilot keeps away</p> : n.why !== null && n.price !== n.rule ? <p>{n.why || "Easing back to your rules"}. By the rules {plain(n.rule)}</p> : <p>By your rules</p>}
          {n.market !== null && <p>Competitors {plain(n.market)}</p>}
        </div>
      )}
    </div>
  );
}
