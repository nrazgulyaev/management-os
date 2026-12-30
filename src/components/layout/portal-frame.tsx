"use client";

import * as React from "react";
import Link from "next/link";
import { PageArrival, useMenuPath } from "@/components/navigation/page-arrival";
import { useHoverPrefetch } from "@/components/navigation/use-hover-prefetch";
import { SlidingMark } from "@/components/motion/sliding-mark";
import { ProfileMenu, type ProfileLink } from "./profile-menu";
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
  personLinks,
  sections,
  banner,
  footer,
  children,
}: {
  brand: React.ReactNode;
  personName: string;
  personMeta?: string;
  initials: string;
  /** The person's own pages in the profile menu. */
  personLinks?: ProfileLink[];
  sections: PortalSection[];
  banner?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = useMenuPath();
  const ready = useHoverPrefetch();
  const active = activePortalNav(sections, pathname);
  const tabs = active ? active.section.items.filter((i) => !i.hidden) : [];

  return (
    <div className="portal">
      {banner}
      <header className="portal-top">
        <div className="portal-bar">
          <div className="portal-brand">{brand}</div>
          <nav className="portal-nav" aria-label="Sections">
            <SlidingMark at={active?.section.label} />
            {sections.map((s) => {
              const on = s === active?.section;
              return (
                <Link key={s.items[0].href} href={s.items[0].href} {...ready(s.items[0].href)} className={on ? "on" : undefined} aria-current={on ? "true" : undefined}>
                  {s.label}
                </Link>
              );
            })}
          </nav>
          <ProfileMenu name={personName} meta={personMeta} initials={initials} links={personLinks} />
        </div>
      </header>
      <main className="portal-main">
        {tabs.length > 1 && (
          <nav className="portal-tabs" aria-label={active?.section.label}>
            <SlidingMark key={active?.section.label} at={active?.item.href} />
            {tabs.map((t) => {
              const on = t === active?.item;
              return (
                <Link key={t.href} href={t.href} {...ready(t.href)} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
                  {t.label}
                </Link>
              );
            })}
          </nav>
        )}
        <PageArrival>{children}</PageArrival>
      </main>
      {footer}
    </div>
  );
}
