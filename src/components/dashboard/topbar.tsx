"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardIcon } from "./icons";
import { SignOutButton } from "@/components/auth/sign-out-button";

/**
 * Sprint _handoff/ Task 5 — Management OS topbar.
 *
 * Shared by both signed-in products. Search on the left opens the command
 * palette; the trail of the current page lives in the page header, where it
 * is a real link. Data (`unreadCount`, `userName`, …) arrives as plain props
 * from the server shell.
 */

interface TopbarProps {
  unreadCount?: number;
  userName?: string;
  userRole?: string;
  userInitials?: string;
  /**
   * DAILY-DIGEST-SPRINT-1 P4.5 — where the bell click navigates.
   * Mgmt OS keeps the historical `/dashboard/notifications/inbox`
   * (the operational notifications surface). Dev OS overrides with
   * `/development-os/agent-digests` (the digest surface — Dev OS
   * has no parallel operational inbox today).
   */
  inboxHref?: string;
  /** Optional slot in the action area — keeps WorkspaceSwitcher / AI
   *  hub buttons reachable without baking them into this file. */
  actions?: React.ReactNode;
  /** What the search opens on: names of things people look up. */
  searchLabel?: string;
}

export function DashboardTopbar({
  unreadCount = 0,
  userName = "Workspace",
  userRole = "Operator",
  userInitials = "AR",
  inboxHref = "/dashboard/notifications/inbox",
  actions,
  searchLabel = "Search villas, bookings, owners, guests",
}: TopbarProps) {
  return (
    <header className="topbar">
      <button
        type="button"
        className="topbar-find"
        onClick={() => window.dispatchEvent(new Event("arconique:open-command-palette"))}
      >
        <DashboardIcon name="search" width={16} height={16} />
        <span className="txt">{searchLabel}</span>
        <span className="kbd">⌘K</span>
      </button>
      <div className="topbar-right ml-auto flex items-center gap-2.5">
        {actions}
        <Link
          href={inboxHref}
          aria-label={`Inbox · ${unreadCount} unread`}
          className="relative p-1.5 text-ink-2 inline-flex"
        >
          <DashboardIcon name="bell" width={17} height={17} />
          {unreadCount > 0 && (
            <span className="absolute top-1 right-1 w-[7px] h-[7px] rounded-full bg-[var(--terra,var(--amber))]" />
          )}
        </Link>
        <div className="flex items-center gap-2 pl-2 border-l border-line">
          <div title={`${userName} · ${userRole}`} className="w-[30px] h-[30px] rounded-full bg-[linear-gradient(135deg,var(--gold,#BC9A5C),var(--terra,#C4583C))] flex items-center justify-center text-[var(--cream-warm,#FAF7F1)] text-[11px] font-medium">
            {userInitials}
          </div>
          <div className="topbar-user-name flex flex-col leading-[1.1]">
            <span className="text-[13px] font-medium">{userName}</span>
            <span className="text-[10.5px] text-ink-3">{userRole}</span>
          </div>
          <SignOutButton variant="icon" className="ml-1 p-1.5 text-ink-3 hover:text-ink inline-flex transition-colors" />
        </div>
      </div>
    </header>
  );
}
