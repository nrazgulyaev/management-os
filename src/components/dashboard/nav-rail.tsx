"use client";

import * as React from "react";
import Link from "next/link";
import { useMenuPath } from "@/components/navigation/page-arrival";
import { useHoverPrefetch } from "@/components/navigation/use-hover-prefetch";
import { SlidingMark } from "@/components/motion/sliding-mark";
import type { DashboardNavGroup } from "@/config/navigation/management";
import { DashboardIcon } from "./icons";
import { NavPopover } from "./nav-popover";
import { activeNavHref, splitRail } from "./sidebar-nav-math";

/** Sections of the product as an icon rail. The pages of a section are tabs
 *  above the content, see `SectionTabs`. */
export function NavRail({
  groups,
  homeHref,
  product,
  focus = null,
}: {
  groups: DashboardNavGroup[];
  /** Matches only itself: every other page lives under it. */
  homeHref: string;
  product: string;
  /** Section titles this person works in; the rest go behind "More". */
  focus?: string[] | null;
}) {
  const active = activeNavHref(groups, useMenuPath(), homeHref);
  const ready = useHoverPrefetch();
  const activeTitle = groups.find((g) => g.items.some((i) => i.href === active))?.title ?? null;
  const { shown, rest } = splitRail(groups, focus, activeTitle);

  const section = (g: DashboardNavGroup) => (
    <Link
      key={g.title}
      href={g.items[0].href}
      {...ready(g.items[0].href)}
      className={"rail-item" + (g.title === activeTitle ? " on" : "") + (g.end ? " end" : "")}
      aria-current={g.title === activeTitle ? "true" : undefined}
    >
      {g.icon && <DashboardIcon name={g.icon} width={20} height={20} />}
      <span>{g.title}</span>
    </Link>
  );

  return (
    <aside className="sidebar rail">
      <Link href={homeHref} className="rail-brand" aria-label={`Arconique ${product}`} title={`Arconique ${product}`}>
        <DashboardIcon name="logo" width={24} height={24} />
      </Link>
      <nav aria-label="Sections">
        <SlidingMark at={activeTitle} />
        {shown.map(section)}
        {rest.length > 0 && (
          <NavPopover
            className="rail-more"
            buttonClassName="rail-item"
            label={
              <>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                  <circle cx="5" cy="12" r="1.6" />
                  <circle cx="12" cy="12" r="1.6" />
                  <circle cx="19" cy="12" r="1.6" />
                </svg>
                <span>More</span>
              </>
            }
          >
            {rest.map((g) => (
              <Link key={g.title} href={g.items[0].href} {...ready(g.items[0].href)}>
                {g.icon && <DashboardIcon name={g.icon} width={17} height={17} />}
                {g.title}
              </Link>
            ))}
          </NavPopover>
        )}
      </nav>
    </aside>
  );
}
