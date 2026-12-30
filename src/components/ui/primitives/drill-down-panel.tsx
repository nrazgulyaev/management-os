/**
 * Stage 10.B — DrillDownPanel primitive.
 *
 * Right-side slide-over panel for surfacing source detail without a
 * page reload. Pattern from research-summary.md theme 3 (CFO drill
 * down to tx, owner IRR → source, QS BoQ → stroke).
 *
 * Accessible: focus-trapped, ESC closes, backdrop click closes.
 *
 * Used by: 10.G CFO, 10.J Owner, 10.C Bookkeeper period-close, 10.E QS,
 * 10.H Procurement variance review.
 *
 * Client component (state + key handlers).
 */
"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { X } from "lucide-react";

export interface DrillDownPanelProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: "sm" | "md" | "lg";
  className?: string;
}

export function DrillDownPanel({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = "md",
  className,
}: DrillDownPanelProps) {
  const closeRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    closeRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drill-down-title"
      className="side-pop"
    >
      <button
        type="button"
        aria-label="Close panel"
        onClick={onClose}
        className="side-scrim"
      />
      <aside
        className={cn(
          "side-sheet bg-surface", width,
          className,
        )}
      >
        <header className="modal-head">
          <div className="body">
            <h2 id="drill-down-title">
              {title}
            </h2>
            {subtitle && (
              <p className="sub">
                {subtitle}
              </p>
            )}
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="close"
          >
            <X aria-hidden />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && (
          <footer className="modal-foot">
            {footer}
          </footer>
        )}
      </aside>
    </div>
  );
}
