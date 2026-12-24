"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/brand/logo";
import { cn } from "@/lib/utils";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Menu, X } from "lucide-react";

/** Side menu of the platform console; on a phone the same groups open from a bar. */

interface NavItem {
  href: string;
  label: string;
}
interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV: NavGroup[] = [
  {
    label: "Start",
    items: [{ href: "/platform", label: "Overview" }],
  },
  {
    label: "Customers",
    items: [
      { href: "/platform/organizations", label: "Organizations" },
      { href: "/platform/support", label: "Support" },
      { href: "/platform/demo-requests", label: "Demo requests" },
      { href: "/platform/revenue", label: "Revenue" },
      { href: "/platform/usage", label: "Usage" },
      { href: "/platform/plans", label: "Plans & pricing" },
    ],
  },
  {
    label: "Platform",
    items: [
      { href: "/platform/billing", label: "Billing" },
      { href: "/platform/agents", label: "AI agents" },
      { href: "/platform/feature-flags", label: "Feature flags" },
      { href: "/development-os/platform/branding", label: "Branding" },
      { href: "/platform/users", label: "Users" },
      { href: "/platform/audit", label: "Audit log" },
      { href: "/platform/system-health", label: "System health" },
    ],
  },
];

function isItemActive(href: string, pathname: string): boolean {
  if (href === "/platform") return pathname === "/platform";
  return pathname === href || pathname.startsWith(href + "/");
}

/** Active-item resolver shared by the sidebar and the mobile menu. */
function useActiveResolver(): (href: string) => boolean {
  const pathname = usePathname() ?? "";
  // `/platform/<orgCode>` (the per-org console) is a dynamic segment that
  // matches no explicit nav entry — attribute it to Organizations so the
  // operator always sees where they are.
  const anyExplicitActive = NAV.some((g) =>
    g.items.some((i) => isItemActive(i.href, pathname)),
  );
  const orgConsoleFallback =
    !anyExplicitActive &&
    pathname.startsWith("/platform/") &&
    pathname !== "/platform";
  return (href) =>
    isItemActive(href, pathname) ||
    (orgConsoleFallback && href === "/platform/organizations");
}

/**
 * Below lg: a sticky top bar with the brand and a Menu toggle that opens the
 * same grouped nav. Closes on navigation.
 */
export function PlatformMobileNav() {
  const isActive = useActiveResolver();
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => setOpen(false), [pathname]);

  return (
    <div className="lg:hidden sticky top-0 z-30 border-b border-line-soft bg-surface">
      <div className="flex items-center justify-between px-4 h-14">
        <Logo
          href="/platform"
          subtitle="Platform"
          title="Arconique platform"
        />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="platform-mobile-nav"
          className="inline-flex items-center gap-2 rounded-[8px] border border-line-soft px-3 h-10 text-[13.5px] text-ink"
        >
          {open ? <X className="h-4 w-4" aria-hidden /> : <Menu className="h-4 w-4" aria-hidden />}
          Menu
        </button>
      </div>
      {open ? (
        <nav id="platform-mobile-nav" className="max-h-[70vh] overflow-y-auto pb-3 border-t border-line-soft">
          {NAV.map((group) => (
            <div key={group.label} className="py-1.5">
              <div className="px-4 pt-2 pb-1 text-[13px] text-ink-tertiary">
                {group.label}
              </div>
              {group.items.map((item) => {
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center min-h-[44px] px-4 text-[14px] border-l-2",
                      active
                        ? "border-accent bg-muted text-ink font-medium"
                        : "border-transparent text-ink-secondary",
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
          <div className="px-2 pt-2 border-t border-line-soft">
            <SignOutButton variant="item" />
          </div>
        </nav>
      ) : null}
    </div>
  );
}

export function PlatformSidebar() {
  const isActive = useActiveResolver();

  return (
    <aside className="platform-side">
      <div className="px-3 pt-1 pb-4">
        <Logo href="/platform" subtitle="Platform" title="Arconique platform" />
      </div>
      <nav className="flex-1">
        {NAV.map((group) => (
          <div key={group.label}>
            <h2>{group.label}</h2>
            {group.items.map((item) => {
              const active = isActive(item.href);
              return (
                <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={cn(active && "on")}>
                  {item.label}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="pt-3">
        <SignOutButton variant="item" />
      </div>
    </aside>
  );
}
