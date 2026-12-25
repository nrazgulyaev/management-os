"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardIcon } from "./icons";
import { ProfileMenu } from "@/components/layout/profile-menu";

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
  /** Where "Settings" in the profile menu goes. */
  settingsHref?: string;
}

export function DashboardTopbar({
  unreadCount = 0,
  userName = "Workspace",
  userRole = "Operator",
  userInitials = "AR",
  inboxHref = "/dashboard/notifications/inbox",
  actions,
  searchLabel = "Search villas, bookings, owners, guests",
  settingsHref = "/dashboard/settings",
}: TopbarProps) {
  return (
    <header className="topbar">
      <button
        type="button"
        className="topbar-find"
        onClick={() => window.dispatchEvent(new Event("arconique:open-command-palette"))}
      >
        <span className="ico"><DashboardIcon name="search" width={17} height={17} /></span>
        <span className="txt">{searchLabel}</span>
        <span className="kbd">⌘K</span>
      </button>
      <div className="topbar-right ml-auto flex items-center gap-2.5">
        {actions}
        <Link
          href={inboxHref}
          aria-label={`Inbox · ${unreadCount} unread`}
          className="topbar-bell"
        >
          <DashboardIcon name="bell" width={17} height={17} />
          {unreadCount > 0 && <span className="dot" />}
        </Link>
        <ProfileMenu name={userName} meta={userRole} initials={userInitials} links={[{ href: settingsHref, label: "Settings" }]} />
      </div>
    </header>
  );
}
