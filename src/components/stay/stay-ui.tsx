import * as React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/* ============================================================
   Guest Stay Portal presentational primitives. They reproduce
   the mockup's block vocabulary (.eyebrow / .sec-t / .card /
   .row / .tl / .pill / .svc / .shead) on the lightened
   hospitality token scope. Server-safe (no client hooks).
   ============================================================ */

export function Eyebrow({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "text-[13px] text-ink-tertiary",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Page title with a way back. */
export function StayHeader({ title, backHref, lead, badge }: { title: string; backHref: string; lead?: React.ReactNode; badge?: React.ReactNode }) {
  return (
    <header className="stay-head">
      <Link href={backHref} aria-label="Back">
        <ArrowLeft size={20} aria-hidden="true" />
      </Link>
      <div>
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
        {badge}
      </div>
    </header>
  );
}

/** Section title block (mockup .sec-t): serif h2 + optional link. */
export function SectionTitle({
  title,
  actionLabel,
  actionHref,
}: {
  title: string;
  actionLabel?: string;
  actionHref?: string;
}) {
  return (
    <div className="flex items-baseline justify-between mb-3.5">
      <h2 className="text-display text-[22px] font-normal leading-[1.15] tracking-[-0.01em] text-ink">
        {title}
      </h2>
      {actionLabel && actionHref && (
        <Link
          href={actionHref}
          className="text-[13px] font-semibold text-terra no-underline"
        >
          {actionLabel}
        </Link>
      )}
    </div>
  );
}

const PILL_TONES = {
  ok: "bg-success-weak text-success",
  gold: "bg-gold-weak text-gold",
  terra: "bg-accent-weak text-terra",
  cream: "bg-muted text-ink-secondary",
} as const;

/** Mono uppercase status pill (mockup .pill). */
export function Pill({
  tone = "cream",
  children,
}: {
  tone?: keyof typeof PILL_TONES;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.1em] font-medium px-[11px] py-[5px] rounded-full",
        PILL_TONES[tone],
      )}
    >
      {children}
    </span>
  );
}
