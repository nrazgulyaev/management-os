"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { DashboardNavGroup } from "@/config/navigation/management";
import { DashboardIcon } from "./icons";
import { activeNavHref, navGroupTitle } from "./sidebar-nav-math";

/**
 * The nav tree of both signed-in products. The group with the home page is
 * always open and has no heading; the others fold, and the one holding the current page opens
 * by itself. What the person opens by hand is remembered for the session.
 */
export function SidebarNav({
  groups,
  homeHref,
  storageKey,
}: {
  groups: DashboardNavGroup[];
  /** Matches only itself: every other page lives under it. */
  homeHref: string;
  storageKey: string;
}) {
  const pathname = usePathname() ?? "";
  const activeHref = activeNavHref(groups, pathname, homeHref);
  const [opened, setOpened] = React.useState<Record<string, boolean>>({});
  const ref = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) setOpened(JSON.parse(saved));
    } catch {
      // private mode or a broken value: start folded
    }
  }, [storageKey]);

  React.useEffect(() => {
    ref.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [activeHref]);

  const toggle = (title: string, open: boolean) =>
    setOpened((prev) => {
      const next = { ...prev, [title]: open };
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // not remembered, still works
      }
      return next;
    });

  return (
    <nav ref={ref} aria-label="Main">
      {groups.map((g, i) => {
        const hasActive = g.items.some((item) => item.href === activeHref);
        const links = g.items.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={"sbn-link" + (item.href === activeHref ? " on" : "")}
            aria-current={item.href === activeHref ? "page" : undefined}
          >
            {item.label}
            {item.badge && <span className="sbn-badge">{item.badge}</span>}
          </Link>
        ));
        if (g.items.some((item) => item.href === homeHref)) {
          return (
            <div key={g.title} className="sbn-items flat">
              {links}
            </div>
          );
        }
        const open = opened[g.title] ?? hasActive;
        const id = `sbn-${storageKey}-${i}`;
        return (
          <div key={g.title}>
            <button
              type="button"
              className={"sbn-row" + (hasActive ? " has-active" : "")}
              aria-expanded={open}
              aria-controls={id}
              onClick={() => toggle(g.title, !open)}
            >
              {g.icon && (
                <span className="ic">
                  <DashboardIcon name={g.icon} width={17} height={17} />
                </span>
              )}
              {navGroupTitle(g.title)}
              <svg className="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <div id={id} className="sbn-items" hidden={!open}>
              {links}
            </div>
          </div>
        );
      })}
    </nav>
  );
}
