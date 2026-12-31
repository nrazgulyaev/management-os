/**
 * os.arconique.com — page building blocks. Server components, no client JS.
 * Styling lives in src/app/(os-site)/os-site.css (scoped to `.osx`).
 */
import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { SIGN_IN, demoHref, trialHref, type OsProduct } from "./site-nav";

/* ---------- headings ---------- */

/** Two-tone headline: muted first line, strong second line. */
export function TwoTone({
  muted,
  strong,
  as = "h2",
  className,
}: {
  muted: React.ReactNode;
  strong: React.ReactNode;
  as?: "h1" | "h2";
  className?: string;
}) {
  const Tag = as;
  return (
    <Tag className={`${as === "h1" ? "osx-h1" : "osx-h2"}${className ? ` ${className}` : ""}`}>
      <span className="osx-mute">{muted}</span>
      <br />
      {strong}
    </Tag>
  );
}

export function Eyebrow({ children, dot = true }: { children: React.ReactNode; dot?: boolean }) {
  return (
    <span className="osx-eyebrow">
      {dot ? <span aria-hidden="true" className="osx-eyebrow-dot" /> : null}
      {children}
    </span>
  );
}

/** Section intro: eyebrow + two-tone title + optional lead, left or centred. */
export function SectionHead({
  eyebrow,
  muted,
  strong,
  lead,
  center = false,
  action,
}: {
  eyebrow?: React.ReactNode;
  muted: React.ReactNode;
  strong: React.ReactNode;
  lead?: React.ReactNode;
  center?: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div
      className={`flex flex-col gap-5 mb-12 ${center ? "items-center text-center" : "md:flex-row md:items-end md:justify-between"}`}
    >
      <div className={`flex flex-col gap-5 ${center ? "items-center" : ""}`}>
        {eyebrow ? <Eyebrow dot={false}>{eyebrow}</Eyebrow> : null}
        <TwoTone muted={muted} strong={strong} />
        {lead ? <p className={`osx-lead m-0 ${center ? "mx-auto" : ""}`}>{lead}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/* ---------- CTAs ---------- */

export function CtaPair({
  light = false,
  demoLabel = "Book a demo",
  trialLabel = "Start 14-day free trial",
  product,
  signIn = false,
}: {
  /** White-on-photo variant. */
  light?: boolean;
  demoLabel?: string;
  trialLabel?: string;
  /** System this page is about: the demo form and the trial open with it chosen. */
  product?: OsProduct;
  /** Adds the "already a customer" line with the sign-in of each system. */
  signIn?: boolean;
}) {
  const systems = SIGN_IN.filter((s) => !product || product === "both" || s.key === product);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-3">
        <Link href={demoHref(product)} className={`osx-btn ${light ? "osx-btn-light" : "osx-btn-dark"}`}>
          {demoLabel}
          <span aria-hidden="true">→</span>
        </Link>
        <Link href={trialHref(product)} className={`osx-btn ${light ? "osx-btn-ghost-w" : "osx-btn-light"}`}>
          {trialLabel}
        </Link>
      </div>
      {signIn ? (
        <p className="m-0 text-[14.5px] leading-relaxed" style={{ color: "var(--os-sub)" }}>
          No credit card for the trial. Already a customer? Log in to{" "}
          {systems.map((s, i) => (
            <React.Fragment key={s.key}>
              {i > 0 ? " or " : null}
              <a href={s.href} className="osx-link" style={{ color: "var(--os-ink)" }}>{s.name}</a>
            </React.Fragment>
          ))}
          .
        </p>
      ) : null}
    </div>
  );
}

export function Chip({
  tone = "plain",
  children,
}: {
  tone?: "plain" | "soon" | "live";
  children: React.ReactNode;
}) {
  return <span className={`osx-chip ${tone === "soon" ? "osx-soon" : tone === "live" ? "osx-live" : ""}`}>{children}</span>;
}

/** Use for anything not live yet — never claim it works. */
export function ComingSoon({ label = "Coming soon" }: { label?: string }) {
  return <Chip tone="soon">{label}</Chip>;
}

/* ---------- photo stage + windows ---------- */

export const PHOTOS = {
  coast: { src: "/os/bali-coast.jpg", alt: "Villas on a cliff above the ocean at sunset" },
  courtyard: { src: "/os/villa-courtyard.webp", alt: "Villa courtyard with a pool and tropical garden" },
  aerial: { src: "/os/project-aerial.webp", alt: "Aerial view of a villa development in the jungle" },
  hillside: { src: "/os/villa-hillside.webp", alt: "Modern villa on a green hillside" },
  pool: { src: "/os/villa-pool.webp", alt: "Villa pool terrace" },
  pool2: { src: "/os/villa-pool-2.webp", alt: "Villa pool surrounded by plants" },
} as const;
export type PhotoKey = keyof typeof PHOTOS;

/** Rounded photo panel that hosts floating product windows. */
export function Stage({
  photo,
  minHeight = 620,
  className,
  children,
  priority = false,
}: {
  photo: PhotoKey;
  minHeight?: number;
  className?: string;
  children?: React.ReactNode;
  priority?: boolean;
}) {
  const p = PHOTOS[photo];
  return (
    <div className={`osx-stage${className ? ` ${className}` : ""}`} style={{ minHeight }}>
      <Image src={p.src} alt={p.alt} fill priority={priority} sizes="(min-width: 1280px) 1240px, 100vw" className="osx-stage-img" />
      {children}
    </div>
  );
}

/** Product window chrome (title bar + body). */
export function Window({
  title,
  dark = false,
  className,
  style,
  children,
}: {
  title?: string;
  dark?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  return (
    <div className={`osx-window${dark ? " osx-window-dark" : ""}${className ? ` ${className}` : ""}`} style={style}>
      <div className="osx-window-bar" aria-hidden="true">
        <i /><i /><i />
        {title ? <span className="ml-2">{title}</span> : null}
      </div>
      {children}
    </div>
  );
}

/* ---------- cards ---------- */

export type Tint = "sky" | "olive" | "sand" | "lemon" | "ink" | "paper";

export function TintCard({
  tint = "paper",
  num,
  title,
  children,
  visual,
  className,
}: {
  tint?: Tint;
  num?: number | string;
  title: React.ReactNode;
  children?: React.ReactNode;
  visual?: React.ReactNode;
  className?: string;
}) {
  const tintClass = tint === "paper" ? "osx-card" : `osx-tint-${tint}`;
  const dark = tint === "olive" || tint === "ink";
  return (
    <div className={`${tintClass} rounded-[var(--os-radius)] p-6 flex flex-col gap-5${className ? ` ${className}` : ""}`}>
      {num != null ? <span className="osx-num">{num}</span> : null}
      {visual ? <div>{visual}</div> : null}
      <div className="mt-auto">
        <h3 className="osx-h3">{title}</h3>
        {children ? (
          <div className="text-[14.5px] leading-relaxed mt-2" style={{ color: dark ? "rgba(255,255,255,0.78)" : "var(--os-sub)" }}>
            {children}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Text + screen row; set `flip` to put the screen on the left. */
export function FeatureRow({
  eyebrow,
  title,
  body,
  bullets,
  screen,
  flip = false,
  badge,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  body: React.ReactNode;
  bullets?: React.ReactNode[];
  screen: React.ReactNode;
  flip?: boolean;
  badge?: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
      <div className={flip ? "lg:order-2" : undefined}>
        <div className="flex flex-wrap items-center gap-2 mb-4">
          {eyebrow ? <span className="osx-small font-medium" style={{ color: "var(--os-indigo)" }}>{eyebrow}</span> : null}
          {badge}
        </div>
        <h3 className="text-[30px] md:text-[36px] leading-[1.08] tracking-[-0.035em] font-medium m-0">{title}</h3>
        <div className="osx-body mt-4 max-w-[520px]">{body}</div>
        {bullets && bullets.length ? (
          <ul className="m-0 mt-6 p-0 list-none flex flex-col gap-3">
            {bullets.map((b, i) => (
              <li key={i} className="flex gap-3 text-[15px]">
                <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: "var(--os-ink)" }} />
                <span>{b}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className={flip ? "lg:order-1" : undefined}>{screen}</div>
    </div>
  );
}

/** Soft backdrop for a screen in a FeatureRow. */
export function ScreenPanel({
  tint = "sky",
  children,
  minHeight = 380,
}: {
  tint?: Tint;
  children: React.ReactNode;
  minHeight?: number;
}) {
  const tintClass = tint === "paper" ? "osx-card" : `osx-tint-${tint}`;
  return (
    <div
      className={`${tintClass} rounded-[var(--os-radius-lg)] p-6 md:p-10 flex items-center justify-center`}
      style={{ minHeight }}
    >
      <div className="w-full">{children}</div>
    </div>
  );
}

/* ---------- comparison table ---------- */

export function CompareTable({
  columns,
  highlight,
  rows,
  caption,
}: {
  /** First column is the row label header. */
  columns: string[];
  /** Index (in `columns`) of the highlighted column. */
  highlight: number;
  rows: { label: string; cells: React.ReactNode[] }[];
  caption?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="osx-table min-w-[640px]">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={c} scope="col" className={i === highlight ? "osx-hl" : undefined}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row" className="font-medium">{r.label}</th>
              {r.cells.map((c, i) => (
                <td key={i} className={i + 1 === highlight ? "osx-hl" : undefined} style={{ color: i + 1 === highlight ? "var(--os-ink)" : "var(--os-sub)" }}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const Yes = () => <span aria-label="Yes" style={{ color: "#0b7a55", fontWeight: 600 }}>✓</span>;
export const No = () => <span aria-label="No" style={{ color: "var(--os-muted)" }}>—</span>;

/* ---------- FAQ ---------- */

export function Faq({ items }: { items: { q: string; a: React.ReactNode }[] }) {
  return (
    <div className="osx-faq">
      {items.map((it) => (
        <details key={it.q}>
          <summary>{it.q}</summary>
          <p>{it.a}</p>
        </details>
      ))}
    </div>
  );
}

/* ---------- stats strip ---------- */

export function StatStrip({ items }: { items: { value: string; label: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
      {items.map((s) => (
        <div key={s.label} className="flex flex-col gap-1.5 pt-5" style={{ borderTop: "1px solid var(--os-line-2)" }}>
          <span className="text-[40px] leading-none tracking-[-0.04em] font-medium">{s.value}</span>
          <span className="osx-small">{s.label}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------- final CTA ---------- */

export function FinalCta({
  muted = "See it with your own villas.",
  strong = "Book a 30-minute demo.",
  product,
  body = "We walk you through the product on a sample portfolio, answer your questions and set up a 14-day trial if it fits.",
}: {
  muted?: React.ReactNode;
  strong?: React.ReactNode;
  body?: React.ReactNode;
  product?: OsProduct;
}) {
  return (
    <section className="osx-section">
      <div className="osx-wrap">
        <div className="osx-cta px-6 py-16 md:px-16 md:py-24">
          <span aria-hidden="true" className="osx-glow" style={{ width: 420, height: 420, left: -120, bottom: -220, background: "#3b5bdb", opacity: 0.55 }} />
          <span aria-hidden="true" className="osx-glow" style={{ width: 360, height: 360, right: -80, top: -180, background: "#7c5cff", opacity: 0.45 }} />
          <span aria-hidden="true" className="osx-glow" style={{ width: 260, height: 260, right: "30%", bottom: -200, background: "#12b886", opacity: 0.3 }} />
          <div className="max-w-[760px]">
            <h2 className="osx-h2">
              <span style={{ color: "rgba(255,255,255,0.5)" }}>{muted}</span>
              <br />
              {strong}
            </h2>
            <p className="text-[17px] leading-relaxed mt-6 mb-10" style={{ color: "rgba(255,255,255,0.7)" }}>{body}</p>
            <CtaPair light product={product} />
          </div>
        </div>
      </div>
    </section>
  );
}
