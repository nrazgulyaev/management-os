"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/brand/logo";
import { BrandFooter, BrandLogo } from "@/components/branding/org-branding";
import { accentCssVars, type OrgBrand } from "@/lib/branding/branding-pure";
import { ownerNav } from "@/config/navigation";
import { cn } from "@/lib/utils";
import { LogOut } from "lucide-react";
import { stopImpersonating } from "@/features/owner-portal/impersonation-actions";
import { signOutAction } from "@/features/auth/actions";

/**
 * Active-state matcher for the owner top-nav.
 * "/owner" (Home) only highlights on the exact route; every other item
 * highlights on its route and any nested route under it
 * (e.g. /owner/statements/[id] → Statements).
 */
function isOwnerNavActive(href: string, pathname: string): boolean {
  if (href === "/owner") return pathname === "/owner";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export interface OwnerShellOwnerContext {
  name: string;
  initials: string;
  villasCount: number;
  isImpersonating: boolean;
}

export function OwnerShell({
  children,
  ownerContext,
  brand,
}: {
  children: React.ReactNode;
  ownerContext: OwnerShellOwnerContext;
  /** White-label brand of the viewer's own org (omit = Arconique default). */
  brand?: OrgBrand | null;
}) {
  const pathname = usePathname();
  return (
    // data-product="owner" scopes the owner-portal component CSS
    // (owner-portal.css uses [data-product="owner"] selectors + the --c-*
    // token alias). The owner cabinet is served on the management host, so
    // the html element is data-product="management" — this nested scope is
    // what makes the calendar / villa / docs / settings primitives resolve.
    <div
      data-product="owner"
      className="min-h-screen bg-canvas"
      // data-product re-declares the palette on THIS element, so the org accent
      // must be applied here too (an ancestor scope would lose to it).
      style={brand?.isCustom ? (accentCssVars(brand.accentHex) as React.CSSProperties) : undefined}
    >
      {ownerContext.isImpersonating && (
        <div
          style={{
            background: "var(--ink, #0F1222)",
            color: "#fff",
            fontSize: 12,
            padding: "6px 24px",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            gap: 16,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
          }}
        >
          <span style={{ fontWeight: 600 }}>OWNER VIEW · DEMO</span>
          <span style={{ opacity: 0.85 }}>Viewing as {ownerContext.name}</span>
          <form action={stopImpersonating}>
            <button
              type="submit"
              style={{
                background: "transparent",
                border: "1px solid rgba(255,255,255,0.4)",
                color: "inherit",
                fontSize: 11,
                padding: "2px 10px",
                borderRadius: 999,
                cursor: "pointer",
                textTransform: "uppercase",
                letterSpacing: "0.04em",
              }}
            >
              Operator view →
            </button>
          </form>
        </div>
      )}
      <header className="sticky top-0 z-40 border-b border-line-soft bg-canvas/90 backdrop-blur">
        <div className="max-w-[1240px] mx-auto flex items-center justify-between gap-4 px-6 md:px-8 h-[68px]">
          <BrandLogo
            brand={brand}
            href="/owner"
            subtitle="Owner"
            title="Arconique Owner Portal"
            fallback={
              <Logo
                href="/owner"
                subtitle="Owner"
                title="Arconique Owner Portal"
              />
            }
          />
          <nav className="hidden lg:flex items-center gap-0.5 rounded-full border border-line-soft bg-surface p-1">
            {ownerNav.map((item) => {
              const active = isOwnerNavActive(item.href, pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "px-3.5 py-1.5 rounded-full text-[13px] whitespace-nowrap transition-colors",
                    active
                      ? "bg-ink text-ink-inverse"
                      : "text-ink-secondary hover:text-ink hover:bg-inset"
                  )}
                  aria-current={active ? "page" : undefined}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex items-center gap-3">
            <div className="hidden lg:flex flex-col text-right leading-tight">
              <span className="text-sm text-ink">{ownerContext.name}</span>
              <span className="text-[11px] text-ink-tertiary">
                {ownerContext.villasCount}{" "}
                {ownerContext.villasCount === 1 ? "villa" : "villas"}
              </span>
            </div>
            <div
              className="h-9 w-9 rounded-full text-white text-[13px] font-medium inline-flex items-center justify-center"
              style={{ background: "linear-gradient(135deg, var(--accent), var(--gold))" }}
            >
              {ownerContext.initials}
            </div>
            <form action={signOutAction}>
              <button
                type="submit"
                aria-label="Sign out"
                title="Sign out"
                className="h-9 w-9 rounded-full border border-line-soft bg-surface hover:bg-muted inline-flex items-center justify-center text-ink-secondary transition-colors"
              >
                <LogOut className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </form>
          </div>
        </div>
        <nav className="lg:hidden border-t border-line-soft overflow-x-auto no-scrollbar">
          <div className="flex gap-1 px-4 py-2">
            {ownerNav.map((item) => {
              const active = isOwnerNavActive(item.href, pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "px-3 py-1.5 rounded-full text-xs whitespace-nowrap transition-colors",
                    active
                      ? "bg-ink text-ink-inverse"
                      : "text-ink-secondary bg-muted"
                  )}
                  aria-current={active ? "page" : undefined}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>
      </header>
      <main className="max-w-[1240px] mx-auto px-6 md:px-8 py-8">
        {children}
      </main>
      <BrandFooter brand={brand} />
    </div>
  );
}
