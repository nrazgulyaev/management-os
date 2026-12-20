"use client";

import * as React from "react";
import Link from "next/link";

/** Dismissible for the current browser session only (returns on next visit). */
export function PastDueBannerClient({
  href,
  label,
  suspendOn,
}: {
  href: string;
  label: string;
  suspendOn: string;
}) {
  const KEY = "billing-past-due-dismissed";
  const [hidden, setHidden] = React.useState(false);
  React.useEffect(() => {
    try {
      if (window.sessionStorage.getItem(KEY) === "1") setHidden(true);
    } catch {
      // storage unavailable — keep showing
    }
  }, []);
  if (hidden) return null;
  return (
    <div
      role="alert"
      className="w-full text-[12px] py-1.5 px-4 bg-[var(--danger-weak,#fbe9e7)] text-ink border-b border-line-soft flex items-center justify-center gap-3 flex-wrap"
    >
      <span>
        <strong>Payment failed — update your card.</strong> Access is suspended on {suspendOn} if the
        subscription stays unpaid.
      </span>
      {href.startsWith("/api/") ? (
        <a href={href} className="underline underline-offset-4">
          {label}
        </a>
      ) : (
        <Link href={href} className="underline underline-offset-4">
          {label}
        </Link>
      )}
      <button
        type="button"
        aria-label="Dismiss for this session"
        className="text-ink-3 hover:text-ink"
        onClick={() => {
          try {
            window.sessionStorage.setItem(KEY, "1");
          } catch {
            // ignore
          }
          setHidden(true);
        }}
      >
        ×
      </button>
    </div>
  );
}
