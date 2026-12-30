import * as React from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { stayDay } from "@/lib/stay-dates";

/** Parts of the inner working pages: figures in one strip, cards, photo rows, empty states. */

export type Tone = "ok" | "warn" | "danger" | "quiet";

export interface Figure {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: Tone;
  /** 0 to 1: how much is done. Drawn under the lead figure. */
  share?: number;
}

const isLong = (value: React.ReactNode) => (typeof value === "string" && value.length > 9) || undefined;

/** One lead figure on green, the rest (or a small chart as children) beside it in the same strip. */
export function FigureStrip({ lead, rest = [], children }: { lead: Figure; rest?: Figure[]; children?: React.ReactNode }) {
  return (
    <section className="figs" aria-label="Figures">
      <div className="lead">
        <span className="k">{lead.label}</span>
        <span className="v" data-long={isLong(lead.value)}>{lead.value}</span>
        {lead.share !== undefined && (
          <span className="bar" aria-hidden>
            <i style={{ width: `${Math.round(Math.min(1, Math.max(0, lead.share)) * 100)}%` }} />
          </span>
        )}
        {lead.sub && <span className="s">{lead.sub}</span>}
      </div>
      {rest.length > 0 && (
        <dl>
          {rest.map((f) => (
            <div key={f.label} data-tone={f.tone}>
              <dt>{f.label}</dt>
              <dd data-long={isLong(f.value)}>{f.value}</dd>
              {f.sub && <span className="s">{f.sub}</span>}
            </div>
          ))}
        </dl>
      )}
      {children}
    </section>
  );
}

/** Title of a page inside a section: where you are, what it says today, what you can do. */
export function WorkHead({
  crumb,
  title,
  lead,
  actions,
}: {
  crumb: { href: string; label: string };
  title: React.ReactNode;
  lead?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="left">
        <div className="crumb">
          <Link href={crumb.href}>{crumb.label}</Link>
        </div>
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

export function WorkCard({
  id,
  title,
  count,
  note,
  aside,
  children,
}: {
  id?: string;
  title: React.ReactNode;
  count?: number;
  note?: React.ReactNode;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="work-card">
      <div className="head">
        <h2>{title}</h2>
        {count !== undefined && <span className="n">{count}</span>}
        {note && <p>{note}</p>}
        {aside && <div className="aside">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** Nothing here yet: says what will appear and how to get there. */
export function WorkEmpty({
  photo = "villa-courtyard",
  title,
  children,
  actions,
}: {
  /** File name in /public/os/bands, without the extension. */
  photo?: string;
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="work-empty">
      <div className="pic" style={{ backgroundImage: `url(/os/bands/${photo}.webp)` }} aria-hidden />
      <div className="txt">
        <h2>{title}</h2>
        {children && <p>{children}</p>}
        {actions && <div className="acts">{actions}</div>}
      </div>
    </div>
  );
}

/** The villa's photo; its code when there is none. */
export function VillaThumb({ url, code }: { url?: string; code: string | null }) {
  return (
    <span className="desk-thumb" style={url ? { backgroundImage: `url(${JSON.stringify(url)})` } : undefined} aria-hidden>
      {!url && (code ?? "")}
    </span>
  );
}

export function DateTile({ iso, tone }: { iso: string; tone?: Tone }) {
  const [day, month] = stayDay(iso).split(" ");
  return (
    <span className="desk-date" data-tone={tone} aria-hidden>
      <b>{day}</b>
      {month}
    </span>
  );
}

export function StateDot({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className="desk-state" data-tone={tone}>
      {children}
    </span>
  );
}

/** Doors to the neighbouring pages, in one quiet line. */
export function WorkLinks({ label, links }: { label: string; links: { href: string; label: string }[] }) {
  return (
    <nav className="work-links" aria-label={label}>
      {links.map((l) => (
        <Link key={l.href} href={l.href}>
          {l.label}
          <ArrowUpRight width={16} height={16} aria-hidden />
        </Link>
      ))}
    </nav>
  );
}
