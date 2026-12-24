import "server-only";
import * as React from "react";
import Link from "next/link";
import { PortalHeading } from "@/components/layout/portal-page-header";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { baliGreeting, baliToday } from "@/lib/greeting";

/** Top of a staff cabinet: greeting, what the page is for, the first steps, key figures. */
export async function StaffHero({
  photo = "project-aerial",
  title,
  lead,
  actions = [],
  extraActions,
  children,
}: {
  photo?: string;
  /** Replaces the greeting. */
  title?: React.ReactNode;
  lead: React.ReactNode;
  actions?: Array<{ href: string; label: string }>;
  extraActions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const me = await getCurrentAppUser().catch(() => null);
  const firstName = me?.fullName?.trim().split(/\s+/)[0];
  return (
    <div className="staff-hero">
    <PortalHeading
      photo={photo}
      title={title ?? (firstName ? `${baliGreeting()}, ${firstName}` : baliGreeting())}
      lead={
        <>
          {baliToday()}. {lead}
        </>
      }
      actions={
        <>
          {actions.map((a, i) => (
            <Link key={a.href + a.label} href={a.href} className={i === 0 ? "btn btn-primary" : "btn btn-secondary"}>
              {a.label}
            </Link>
          ))}
          {extraActions}
        </>
      }
    />
    {children && <div className="day-cards">{children}</div>}
    </div>
  );
}
