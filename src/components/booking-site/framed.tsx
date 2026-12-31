"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ExternalLink } from "lucide-react";

/**
 * Booking pages opened by public/book/widget.js stand inside the company's own
 * website. There the window around them already carries the company's name, and
 * there is no address bar. `data-framed` on <html> hides `.not-framed` and shows
 * `.framed-only` (theme-direct.css). It is set before the first paint and stays
 * while the guest moves between pages.
 */
export const MarkFramed = () => (
  <script dangerouslySetInnerHTML={{ __html: "if(window.self!==window.top)document.documentElement.dataset.framed=''" }} />
);

/** The same page in its own window, where it can be bookmarked. */
export function FramedPageLink({ label }: { label: string }) {
  const path = usePathname();
  const query = useSearchParams().toString();
  return (
    <a href={query ? `${path}?${query}` : (path ?? "")} target="_blank" rel="noopener" className="framed-only min-w-0 items-center gap-2 text-sm text-ink-secondary hover:text-ink">
      <ExternalLink aria-hidden className="h-4 w-4 shrink-0" />
      {label}
    </a>
  );
}

/** A payment page may refuse to open inside another website, so it takes the whole window. */
export function leaveFor(url: string) {
  try {
    if (window.top) {
      window.top.location.href = url;
      return;
    }
  } catch {
    // The browser keeps the frame inside: open it here.
  }
  window.location.assign(url);
}
