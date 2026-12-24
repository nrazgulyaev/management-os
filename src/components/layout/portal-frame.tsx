"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { activePortalNav, type PortalSection } from "./portal-frame-math";

export type { PortalNavItem, PortalSection } from "./portal-frame-math";

/**
 * The frame every external cabinet shares (investor, buyer): brand and person
 * on top, sections as a pill bar, the open section's pages as a row of tabs.
 * On phones the pill bar scrolls sideways under the brand row.
 */
export function PortalFrame({
  brand,
  personName,
  personMeta,
  initials,
  sections,
  banner,
  footer,
  children,
}: {
  brand: React.ReactNode;
  personName: string;
  personMeta?: string;
  initials: string;
  sections: PortalSection[];
  banner?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const active = activePortalNav(sections, pathname);
  const tabs = active ? active.section.items.filter((i) => !i.hidden) : [];

  return (
    <div className="portal">
      {banner}
      <header className="portal-top">
        <div className="portal-bar">
          <div className="portal-brand">{brand}</div>
          <nav className="portal-nav" aria-label="Sections">
            {sections.map((s) => {
              const on = s === active?.section;
              return (
                <Link key={s.items[0].href} href={s.items[0].href} className={on ? "on" : undefined} aria-current={on ? "true" : undefined}>
                  {s.label}
                </Link>
              );
            })}
          </nav>
          <div className="portal-person">
            <div className="who">
              <span className="name">{personName}</span>
              {personMeta && <span className="meta">{personMeta}</span>}
            </div>
            <span className="ava" aria-hidden>
              {initials}
            </span>
            <SignOutButton variant="icon" />
          </div>
        </div>
      </header>
      <main className="portal-main">
        {tabs.length > 1 && (
          <nav className="portal-tabs" aria-label={active?.section.label}>
            {tabs.map((t) => {
              const on = t === active?.item;
              return (
                <Link key={t.href} href={t.href} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
                  {t.label}
                </Link>
              );
            })}
          </nav>
        )}
        {children}
      </main>
      {footer}
    </div>
  );
}
