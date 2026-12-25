/** Building blocks shared by the investor and the buyer cabinet. Server components. */
import * as React from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { smoothPath } from "@/components/dashboard/overview-charts-math";

/** Day and month on a tile. */
export function DateTile({ iso, tone }: { iso: string; tone?: "danger" }) {
  const [d, m] = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(`${iso.slice(0, 10)}T00:00:00Z`))
    .split(" ");
  return (
    <span className="desk-date" data-tone={tone} aria-hidden>
      <b>{d}</b>
      {m}
    </span>
  );
}

/** A value over time: one soft line, the last point carries the accent. */
export function ValueLine({ points, label }: { points: { label: string; value: number; display: string }[]; label: string }) {
  if (points.length < 2) return null;
  const top = Math.max(...points.map((p) => p.value), 0) || 1;
  const last = points.length - 1;
  const pts = points.map((p, i) => ({ x: ((i + 0.5) / points.length) * 100, y: 100 - (Math.max(0, p.value) / top) * 78 }));
  const line = smoothPath(pts);
  return (
    <div className="rev-chart" role="img" aria-label={`${label}: ${points.map((p) => `${p.label} ${p.display}`).join(", ")}`}>
      <div className="plot">
        <svg className="fill" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id="value-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--t-accent-fill)" stopOpacity="0.32" />
              <stop offset="1" stopColor="var(--t-accent-fill)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${line} L${pts[last]!.x} 100 L${pts[0]!.x} 100 Z`} fill="url(#value-fill)" />
        </svg>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path d={line} fill="none" stroke="var(--t-accent-fill)" strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {points.map((p, i) => (
          <span key={i} className="pt" data-on={i === last ? "" : undefined} style={{ left: `${pts[i]!.x}%`, top: `${pts[i]!.y}%` }}>
            <b>{p.display}</b>
          </span>
        ))}
      </div>
      <div className="months">
        {points.map((p, i) => <span key={i} data-on={i === last ? "" : undefined}>{p.label}</span>)}
      </div>
    </div>
  );
}

export interface SplitPart {
  label: string;
  display: string;
  value: number;
  tone: "main" | "second" | "rest";
}

/** One sum and what it consists of. */
export function SplitBar({ title, total, parts }: { title: string; total: string; parts: SplitPart[] }) {
  const sum = parts.reduce((a, p) => a + Math.max(0, p.value), 0);
  return (
    <div className="split">
      <p className="h"><span>{title}</span><b>{total}</b></p>
      <div className="bar" aria-hidden>
        {sum > 0 && parts.filter((p) => p.value > 0).map((p) => <i key={p.label} data-tone={p.tone} style={{ flexGrow: p.value / sum }} />)}
      </div>
      <ul>
        {parts.map((p) => (
          <li key={p.label} data-tone={p.tone}><span>{p.label}</span><b>{p.display}</b></li>
        ))}
      </ul>
    </div>
  );
}

/** A home on its photo; the facts sit on frosted glass. */
export function PhotoCard({ href, photo, badge, title, value, facts, pct, children }: {
  href: string;
  photo: string | null;
  badge?: string;
  title: string;
  value?: string;
  /** Pairs written on one line: left, right. */
  facts: [string, string][];
  /** Progress of the build, 0 to 100. */
  pct?: number | null;
  children?: React.ReactNode;
}) {
  return (
    <Link href={href} className="villa-shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
      {badge && <span className="tagged">{badge}</span>}
      <span className="glass">
        <span className="line"><b>{title}</b>{value && <b>{value}</b>}</span>
        {pct != null && <i aria-hidden><u style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} /></i>}
        {facts.map(([a, b]) => <span key={a} className="line s"><span>{a}</span><span>{b}</span></span>)}
        {children}
      </span>
    </Link>
  );
}

export function CardHead({ title, note, href, link }: { title: React.ReactNode; note?: React.ReactNode; href?: string; link?: string }) {
  return (
    <div className="soft-head">
      <div>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      {href && <Link href={href}>{link ?? "View all"}</Link>}
    </div>
  );
}

/** The one thing to do next, on the dark card. */
export function NextCard({ kicker, title, text, foot, href, link }: {
  kicker: string;
  title: React.ReactNode;
  text: React.ReactNode;
  foot?: React.ReactNode;
  href: string;
  link: string;
}) {
  return (
    <section className="assist-card next-card">
      <p className="kick">{kicker}</p>
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="foot">
        {foot && <small>{foot}</small>}
        <Link href={href}>{link}<ArrowUpRight width={16} height={16} aria-hidden /></Link>
      </div>
    </section>
  );
}

export interface BuildStage {
  id: string;
  name: string;
  date: string;
  state: "done" | "now" | "late" | "ahead";
  note: string;
}

/** The build from the first stage to the last on one track. */
export function StageTrack({ stages }: { stages: BuildStage[] }) {
  return (
    <ol className="stages">
      {stages.map((s) => (
        <li key={s.id} data-state={s.state} aria-current={s.state === "now" ? "step" : undefined}>
          <span className="dot" aria-hidden />
          <b>{s.name}</b>
          <span className="d">{s.date}</span>
          <small>{s.note}</small>
        </li>
      ))}
    </ol>
  );
}
