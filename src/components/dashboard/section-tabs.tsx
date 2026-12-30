"use client";

import * as React from "react";
import Link from "next/link";
import { useMenuPath } from "@/components/navigation/page-arrival";
import { useHoverPrefetch } from "@/components/navigation/use-hover-prefetch";
import { SlidingMark } from "@/components/motion/sliding-mark";
import type { DashboardNavGroup } from "@/config/navigation/management";
import { NavPopover } from "./nav-popover";
import { activeNavHref } from "./sidebar-nav-math";

/** Pages of the open section. Daily ones are tabs, the others sit in "More";
 *  when one of those is open it takes a tab so the person sees where they are. */
export function SectionTabs({ groups, homeHref }: { groups: DashboardNavGroup[]; homeHref: string }) {
  const active = activeNavHref(groups, useMenuPath(), homeHref);
  const ready = useHoverPrefetch();
  const ref = React.useRef<HTMLDivElement>(null);
  const group = groups.find((g) => g.items.some((i) => i.href === active));

  React.useEffect(() => {
    ref.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  if (!group || group.items.length < 2) return null;
  const tabs = group.items.filter((i) => !i.more || i.href === active);
  const rest = group.items.filter((i) => i.more && i.href !== active);

  return (
    <nav className="section-tabs" aria-label={`${group.title} pages`}>
      <div className="strip" ref={ref}>
        <SlidingMark key={group.title} at={active} />
        {tabs.map((i) => (
          <Link
            key={i.href}
            href={i.href}
            {...ready(i.href)}
            className={i.href === active ? "on" : undefined}
            aria-current={i.href === active ? "page" : undefined}
          >
            {i.label}
          </Link>
        ))}
      </div>
      {rest.length > 0 && (
        <NavPopover label="More" buttonClassName="more">
          {rest.map((i) => (
            <Link key={i.href} href={i.href} {...ready(i.href)}>
              {i.label}
            </Link>
          ))}
        </NavPopover>
      )}
    </nav>
  );
}
