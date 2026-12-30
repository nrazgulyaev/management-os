"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { marketingNav } from "@/config/navigation";
import { subscriptionUrl } from "@/lib/marketing/cross-product-links";
import { cn } from "@/lib/utils";

export function PublicHeader() {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const [scrolled, setScrolled] = React.useState(false);

  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  React.useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // HF-18 — exclusion now lives at the layout level
  // (src/app/(public)/products/layout.tsx) so it correctly handles
  // middleware-rewritten subdomain traffic. PublicHeader renders
  // unconditionally here; the products sub-layout overrides the parent
  // (public) layout that mounts <PublicHeader>.

  return (
    <header
      className={cn(
        "sticky top-0 z-40 w-full border-b transition-colors duration-300",
        scrolled
          ? "border-line-soft bg-canvas/85 backdrop-blur-md"
          : "border-transparent bg-transparent"
      )}
    >
      <div className="max-w-[1400px] mx-auto flex items-center justify-between px-6 md:px-8 h-16">
        <Logo />
        <nav className="hidden lg:flex items-center gap-1">
          {marketingNav.map((item) => {
            const isExternal = /^https?:\/\//.test(item.href);
            const active =
              !isExternal &&
              (item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href));
            const className = cn(
              "relative px-3 py-2 text-sm transition-colors rounded-sm",
              active ? "text-ink" : "text-ink-secondary hover:text-ink"
            );
            const inner = (
              <>
                {item.label}
                {active && (
                  <span className="absolute left-3 right-3 -bottom-[1px] h-px bg-ink" />
                )}
              </>
            );
            return isExternal ? (
              <a key={item.href} href={item.href} className={className}>
                {inner}
              </a>
            ) : (
              <Link key={item.href} href={item.href} className={className}>
                {inner}
              </Link>
            );
          })}
        </nav>
        <div className="hidden md:flex items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <a href={subscriptionUrl("/login")}>Sign in</a>
          </Button>
          <Button asChild size="sm" variant="primary">
            <a href={subscriptionUrl("/signup")}>Get started free</a>
          </Button>
        </div>
        <button
          className="lg:hidden p-2 text-ink"
          onClick={() => setOpen((v) => !v)}
          aria-label="Toggle menu"
        >
          {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>
      {open && (
        <div className="lg:hidden border-t border-line-soft bg-canvas">
          <nav className="flex flex-col py-2">
            {marketingNav.map((item) => {
              const isExternal = /^https?:\/\//.test(item.href);
              const className = "px-6 py-3 text-sm text-ink hover:bg-muted";
              return isExternal ? (
                <a key={item.href} href={item.href} className={className}>
                  {item.label}
                </a>
              ) : (
                <Link key={item.href} href={item.href} className={className}>
                  {item.label}
                </Link>
              );
            })}
            <div className="border-t border-line-soft mt-2 p-4 flex gap-2">
              <Button asChild variant="secondary" size="sm" className="flex-1">
                <a href={subscriptionUrl("/login")}>Sign in</a>
              </Button>
              <Button asChild size="sm" className="flex-1">
                <a href={subscriptionUrl("/signup")}>Get started free</a>
              </Button>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
