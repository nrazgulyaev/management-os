"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMenuPath } from "@/components/navigation/page-arrival";
import { openingPage } from "@/components/navigation/pending-page";
import * as Dialog from "@radix-ui/react-dialog";
import { SlidingMark } from "@/components/motion/sliding-mark";
import type { DashboardNavGroup } from "@/config/navigation/management";
import { DashboardIcon } from "./icons";
import { activeNavHref } from "./sidebar-nav-math";

/** The rail on a phone: four sections at the bottom, every page behind "More". */
export function MobileNav({
  groups,
  homeHref,
  focus = null,
}: {
  groups: DashboardNavGroup[];
  homeHref: string;
  focus?: string[] | null;
}) {
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname() ?? "";
  const active = activeNavHref(groups, useMenuPath(), homeHref);
  const activeTitle = groups.find((g) => g.items.some((i) => i.href === active))?.title ?? null;
  const tabs = (focus ? groups.filter((g) => focus.includes(g.title)) : groups).slice(0, 4);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <nav className="phone-tabs" aria-label="Sections">
        <SlidingMark at={activeTitle} />
        {tabs.map((g) => (
          <Link
            key={g.title}
            href={g.items[0].href}
            className={"rail-item" + (g.title === activeTitle ? " on" : "")}
            aria-current={g.title === activeTitle ? "true" : undefined}
          >
            {g.icon && <DashboardIcon name={g.icon} width={21} height={21} />}
            <span>{g.title}</span>
          </Link>
        ))}
        <Dialog.Trigger className={"rail-item" + (tabs.some((g) => g.title === activeTitle) ? "" : " on")}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
          </svg>
          <span>More</span>
        </Dialog.Trigger>
      </nav>
      <Dialog.Portal>
        <Dialog.Overlay className="phone-menu-back" />
        <Dialog.Content className="phone-menu" aria-describedby={undefined}>
          <div className="top">
            <Dialog.Title>All sections</Dialog.Title>
            <Dialog.Close aria-label="Close" className="btn btn-secondary">Close</Dialog.Close>
          </div>
          {groups.map((g) => (
            <details key={g.title} open={g.title === activeTitle} name="phone-menu">
              <summary>
                {g.icon && <DashboardIcon name={g.icon} width={20} height={20} />}
                {g.title}
              </summary>
              <div>
                {g.items.map((i) => (
                  <Link
                    key={i.href}
                    href={i.href}
                    className={i.href === active ? "on" : undefined}
                    onClick={() => {
                      if (i.href !== pathname) openingPage(i.href);
                      setOpen(false);
                    }}
                  >
                    {i.label}
                  </Link>
                ))}
              </div>
            </details>
          ))}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
