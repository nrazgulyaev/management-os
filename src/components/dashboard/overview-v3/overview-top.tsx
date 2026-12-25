/**
 * "Tropical hospitality" overview top block (server components, no client JS).
 * Every figure is passed in from data the overview page already loads.
 */
import * as React from "react";
import Link from "next/link";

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

/** Thin-stroke vertical bar chart: 2px bars with a round cap dot, last bar highlighted. */
export function ThinBars({ data, ariaLabel }: { data: BarDatum[]; ariaLabel: string }) {
  const empty = data.length === 0;
  const rows: (BarDatum & { ghost?: boolean })[] = empty
    ? Array.from({ length: 6 }, (_, i) => ({ label: "", value: [30, 52, 40, 66, 48, 78][i]!, display: "", ghost: true }))
    : padMonths(data, 6);
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  const lastIdx = rows.length - 1;
  return (
    <div className="flex flex-1 flex-col">
      <div
        role="img"
        aria-label={empty ? "No gross revenue recorded yet" : ariaLabel}
        className="relative flex items-stretch"
        style={{ flex: "1 1 200px", minHeight: 200, gap: "clamp(4px,2vw,18px)", paddingTop: 30 }}
      >
        {rows.map((r, i) => {
          const h = Math.max(4, Math.round((r.value / max) * 100));
          const on = !r.ghost && i === lastIdx;
          const col = r.ghost ? "var(--t-line)" : on ? "var(--t-accent-fill)" : "var(--t-line-strong)";
          return (
            <div key={i} className="relative flex-1 min-w-0 flex flex-col justify-end items-center">
              {on && r.display ? (
                <span
                  className="absolute whitespace-nowrap text-[12px] font-semibold rounded-lg px-2 py-1"
                  style={{ bottom: `calc(${h}% + 16px)`, background: "var(--t-accent)", color: "#fff", right: "calc(50% - 14px)" }}
                >
                  {r.display}
                </span>
              ) : null}
              <span className="rounded-full" style={{ width: 8, height: 8, background: col }} />
              <span style={{ width: 2, height: `${h}%`, maxHeight: "calc(100% - 8px)", background: col, borderRadius: 1 }} />
            </div>
          );
        })}
      </div>
      <div className="flex mt-2 text-[12px]" style={{ gap: "clamp(4px,2vw,18px)", color: "var(--t-ink-4)" }}>
        {empty ? (
          <p className="m-0 w-full text-center">Revenue bars appear once bookings are recorded.</p>
        ) : (
          rows.map((r, i) => (
            <span key={i} className="flex-1 min-w-0 text-center truncate">
              {r.label}
            </span>
          ))
        )}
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
  const chip =
    delta?.tone === "up"
      ? { background: "var(--t-second-weak)", color: "#1A5A3C" }
      : delta?.tone === "down"
        ? { background: "var(--t-accent-weak)", color: "#8F2F18" }
        : { background: "var(--t-line-soft)", color: "var(--t-ink-3)" };
  return (
    <section
      className="min-w-0 h-full flex flex-col gap-5"
      style={{ background: "#fff", border: "1px solid var(--t-line)", borderRadius: 24, padding: "clamp(18px,3vw,28px)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px]" style={{ color: "var(--t-ink-3)" }}>
            Gross booking revenue · last 6 months
          </div>
          <div className="flex flex-wrap items-baseline gap-3 mt-1.5">
            <div
              className="tx-serif leading-none [overflow-wrap:anywhere]"
              style={{ fontSize: "clamp(34px,6vw,60px)", color: "var(--t-ink)" }}
            >
              {total ? `IDR ${total}` : "No revenue yet"}
            </div>
            {delta ? (
              <span className="text-[13px] font-semibold rounded-full px-2.5 py-1" style={chip}>
                {delta.text}
              </span>
            ) : null}
          </div>
        </div>
        <Link
          href="/dashboard/finance"
          className="inline-flex items-center min-h-[44px] px-1 text-[14px] font-medium hover:underline"
          style={{ color: "var(--t-accent)" }}
        >
          Finance
        </Link>
      </div>
      <ThinBars data={bars} ariaLabel={barsAria} />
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
      className="tx-hero min-w-0 relative overflow-hidden flex flex-col gap-4"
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
