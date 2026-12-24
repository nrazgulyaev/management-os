/**
 * Impersonation banner overlay (Stage 10.7 Phase 4 #6).
 *
 * Server component. Renders only for a VERIFIED active session (signed
 * cookie + live session row + operator still on an allowlist) — never from a
 * bare cookie. Shows the target org, who is viewing, and an Exit button.
 * Mounted in the platform layout AND the dashboard / development-os layouts
 * so it stays visible while browsing the customer's cabinets.
 */

import * as React from "react";
import { getActiveImpersonation } from "@/features/impersonation/active";
import { ImpersonationEndButton } from "./impersonation-end-button";

export async function ImpersonationBanner() {
  const active = await getActiveImpersonation();
  if (!active) return null;

  const expiresInMin = Math.max(
    0,
    Math.ceil((active.expiresAt.getTime() - Date.now()) / 60_000),
  );

  return (
    <div className="sticky top-0 z-50 bg-warning text-ink-inverse border-b border-warning/60 shadow-soft-card">
      <div className="max-w-[1400px] mx-auto px-6 md:px-8 py-3 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-[10px] tracking-[0.18em] uppercase font-medium bg-accent text-ink-inverse rounded-full px-3 py-1">
            Read-only
          </span>
          <span className="text-sm font-medium truncate">
            Viewing as customer{" "}
            <span className="font-mono">{active.organizationCode}</span>
            {" · "}
            <span className="opacity-80">changes are disabled</span>
          </span>
          <span className="text-xs opacity-70 hidden md:inline">
            {active.operatorEmail} ({active.tier}) · session ends in ~
            {expiresInMin}m
          </span>
        </div>
        <ImpersonationEndButton />
      </div>
    </div>
  );
}
