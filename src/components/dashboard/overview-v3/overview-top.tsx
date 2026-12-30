/**
 * "Tropical hospitality" overview top block (server components, no client JS).
 * Every figure is passed in from data the overview page already loads.
 */
import * as React from "react";
import Link from "next/link";
import { smoothPath } from "@/components/dashboard/overview-charts-math";

export type BarDatum = { label: string; value: number; display: string };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Show a full window even when only the last few months have revenue:
 *  missing leading months render as zero-height bars with their labels. */
function padMonths(data: BarDatum[], count: number): BarDatum[] {
  if (data.length >= count) return data;
  const first = MONTHS.indexOf(String(data[0]?.label ?? "").slice(0, 3));
  if (first < 0) return data;
  const lead: BarDatum[] = [];
  for (let k = count - data.length; k >= 1; k--) {
    lead.push({ label: MONTHS[(first - k + 120) % 12]!, value: 0, display: "" });
  }
  return [...lead, ...data];
}

/** One soft line over the months; the current month carries the accent. */
export function RevenueLine({ data, ariaLabel, topLabel = "best", pad = true }: { data: BarDatum[]; ariaLabel: string; topLabel?: string; /** False: only the months given, no empty ones before them. */ pad?: boolean }) {
  if (data.length === 0) {
    return <p className="rev-none">The line appears once bookings are recorded.</p>;
  }
  const rows = pad ? padMonths(data, 6) : data;
  const top = Math.max(...rows.map((r) => r.value), 0) || 1;
  const last = rows.length - 1;
  // Each month sits in the middle of its column; zero is the bottom edge.
  const pts = rows.map((r, i) => ({ x: ((i + 0.5) / rows.length) * 100, y: 100 - (Math.max(0, r.value) / top) * 78 }));
  const line = smoothPath(pts);
  const best = rows.reduce((b, r, i) => (r.value > rows[b]!.value ? i : b), 0);
  return (
    <div className="rev-chart" role="img" aria-label={ariaLabel}>
      <div className="plot">
        <svg className="fill" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id="rev-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--t-accent-fill)" stopOpacity="0.3" />
              <stop offset="1" stopColor="var(--t-accent-fill)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${line} L${pts[last]!.x} 100 L${pts[0]!.x} 100 Z`} fill="url(#rev-fill)" />
        </svg>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id="rev-line" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="var(--t-signal, #c99a4b)" />
              <stop offset="1" stopColor="var(--t-accent-fill)" />
            </linearGradient>
          </defs>
          <path d={line} fill="none" stroke="url(#rev-line)" strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {rows.map((r, i) => (
          <span key={i} className="pt" data-on={i === last ? "" : undefined} style={{ left: `${pts[i]!.x}%`, top: `${pts[i]!.y}%` }}>
            {r.display && <b>{r.display.replace(/^IDR /, "")}</b>}
          </span>
        ))}
      </div>
      <div className="months">
        {rows.map((r, i) => (
          <span key={i} data-on={i === last ? "" : undefined}>
            {r.label}
            {i === best && r.value > 0 && <small>{topLabel}</small>}
          </span>
        ))}
      </div>
    </div>
  );
}

export function RevenueHero({
  total,
  delta,
  bars,
  barsAria,
}: {
  total: string | null;
  delta: { text: string; tone: "up" | "down" | "flat" } | null;
  bars: BarDatum[];
  barsAria: string;
}) {
  return (
    <section className="soft-card rev">
      <div className="soft-head">
        <div>
          <h2>Booking <em>revenue</em></h2>
          <p>Gross, last 6 months</p>
        </div>
        <Link href="/dashboard/finance">Finance</Link>
      </div>
      <div className="rev-total">
        <b>{total ? `IDR ${total}` : "No revenue yet"}</b>
        {delta && <span data-tone={delta.tone}>{delta.text}</span>}
      </div>
      <RevenueLine data={bars} ariaLabel={barsAria} />
    </section>
  );
}

export type AttentionItem = { text: string; href: string };

export function AttentionHero({
  pills,
  headline,
  items,
  ctaHref,
  ctaLabel,
}: {
  pills: { text: string; warm?: boolean }[];
  headline: string;
  items: AttentionItem[];
  ctaHref: string;
  ctaLabel: string;
}) {
  return (
    <section
      className="tx-hero h-full min-w-0 relative overflow-hidden flex flex-col gap-4"
      style={{ borderRadius: 24, padding: "clamp(18px,3vw,28px)" }}
    >
      <div className="flex items-center gap-2 text-[13px]" style={{ color: "#D3E4DA" }}>
        <span aria-hidden="true" className="rounded-full" style={{ width: 8, height: 8, background: "#9BE3B9" }} />
        Today at a glance
      </div>
      <div className="flex flex-wrap gap-2">
        {pills.map((p) => (
          <span
            key={p.text}
            className={`text-[13px] font-semibold rounded-full px-3 py-2 ${p.warm ? "" : "tx-glass"}`}
            style={p.warm ? { background: "#F6D9C9", color: "#6B2A0E" } : { color: "#fff" }}
          >
            {p.text}
          </span>
        ))}
      </div>
      <p className="tx-serif m-0 text-[clamp(18px,2.4vw,22px)] leading-[1.35]" style={{ color: "#fff" }}>
        {headline}
      </p>
      {items.length > 0 ? (
        <ul className="m-0 p-0 list-none flex flex-col gap-2">
          {items.slice(0, 2).map((it) => (
            <li key={it.text}>
              <Link
                href={it.href}
                className="tx-glass flex items-center min-h-[44px] px-3.5 py-2.5 rounded-[14px] text-[14px] [overflow-wrap:anywhere]"
                style={{ color: "#fff" }}
              >
                {it.text}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-[14px]" style={{ color: "#D3E4DA" }}>
          Nothing needs your attention right now.
        </p>
      )}
      <Link
        href={ctaHref}
        className="mt-auto self-start inline-flex items-center min-h-[44px] px-4 rounded-xl text-[14px] font-semibold"
        style={{ background: "#fff", color: "#0F2A20" }}
      >
        {ctaLabel}
      </Link>
    </section>
  );
}

export function PhotoKpi({
  label,
  value,
  note,
  image,
  href,
  chip,
}: {
  label: string;
  value: string;
  note: string;
  image: string;
  href?: string;
  chip?: string | null;
}) {
  const body = (
    <article className="tx-card h-full" style={{ backgroundImage: `url(${image})`, minHeight: 220 }}>
      <div className="flex items-center justify-between gap-2 text-[13px] font-medium">
        <span className="min-w-0">{label}</span>
        {chip ? <span className="tx-glass rounded-full px-2.5 py-1 text-[12px] whitespace-nowrap">{chip}</span> : null}
      </div>
      <div className="tx-glass rounded-[18px] px-[18px] py-4">
        <div className="tx-serif leading-none [overflow-wrap:anywhere]" style={{ fontSize: "clamp(28px,4vw,38px)" }}>
          {value}
        </div>
        <div className="text-[13px] mt-2" style={{ color: "rgba(255,255,255,.92)" }}>
          {note}
        </div>
      </div>
    </article>
  );
  return href ? (
    <Link href={href} className="block min-w-0 rounded-[24px]">
      {body}
    </Link>
  ) : (
    <div className="min-w-0">{body}</div>
  );
}
