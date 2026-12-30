"use client";

import * as React from "react";
import { Logo } from "@/components/brand/logo";
import { BrandFooter, BrandLogo } from "@/components/branding/org-branding";
import { accentCssVars, type OrgBrand } from "@/lib/branding/branding-pure";
import { PortalFrame, type PortalSection } from "@/components/layout/portal-frame";
import { stopImpersonating } from "@/features/owner-portal/impersonation-actions";

const SECTIONS: PortalSection[] = [
  { label: "Home", items: [{ href: "/owner", label: "Home", exact: true }] },
  {
    label: "Money",
    items: [
      { href: "/owner/statements", label: "Statements" },
      { href: "/owner/service-charge", label: "Service charge" },
      { href: "/owner/revenue", label: "Revenue" },
      { href: "/owner/distributions", label: "Payouts" },
    ],
  },
  { label: "Villas", items: [{ href: "/owner/villas", label: "Villas" }] },
  {
    label: "Calendar",
    items: [
      { href: "/owner/calendar", label: "Calendar" },
      { href: "/owner/bookings", label: "Bookings" },
      { href: "/owner/stays", label: "My stays" },
    ],
  },
  { label: "Inbox", items: [{ href: "/owner/inbox", label: "Inbox" }] },
  { label: "Documents", items: [{ href: "/owner/documents", label: "Documents" }] },
  {
    label: "Settings",
    items: [
      { href: "/owner/preferences", label: "Preferences" },
      { href: "/owner/preferences/payout", label: "Payout account" },
      { href: "/owner/preferences/calendar", label: "Calendar links" },
    ],
  },
];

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
      <PortalFrame
        brand={
          <BrandLogo
            brand={brand}
            href="/owner"
            subtitle="Owner portal"
            title="Arconique Owner Portal"
            fallback={<Logo href="/owner" subtitle="Owner portal" title="Arconique Owner Portal" />}
          />
        }
        personName={ownerContext.name}
        personMeta={`${ownerContext.villasCount} ${ownerContext.villasCount === 1 ? "villa" : "villas"}`}
        initials={ownerContext.initials}
        personLinks={[
          { href: "/owner/preferences", label: "Preferences" },
          { href: "/owner/preferences/payout", label: "Payout account" },
        ]}
        sections={SECTIONS}
        footer={<BrandFooter brand={brand} />}
        banner={
          ownerContext.isImpersonating ? (
            <div className="portal-viewing">
              <span>
                <strong>Owner view.</strong> You are looking at the portal as {ownerContext.name}.
              </span>
              <form action={stopImpersonating}>
                <button type="submit">Back to operator view</button>
              </form>
            </div>
          ) : null
        }
      >
        {children}
      </PortalFrame>
    </div>
  );
}
