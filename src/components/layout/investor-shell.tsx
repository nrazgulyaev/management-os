"use client";

import * as React from "react";
import { Logo } from "@/components/brand/logo";
import { BrandFooter, BrandLogo } from "@/components/branding/org-branding";
import type { OrgBrand } from "@/lib/branding/branding-pure";
import { PortalFrame } from "@/components/layout/portal-frame";
import { investorSections } from "@/components/investor-portal/portal-shell";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import type { ReportingLanguage } from "@/lib/development/constants/investor-constants";
import { stopImpersonatingInvestor } from "@/features/investor-portal/impersonation-actions";

export interface InvestorShellContext {
  name: string;
  initials: string;
  investorCode: string;
  isImpersonating: boolean;
  reportingLanguage: ReportingLanguage;
}

export function InvestorShell({
  children,
  ctx,
  brand,
}: {
  children: React.ReactNode;
  ctx: InvestorShellContext;
  /** White-label brand of the viewer's own org (omit = Arconique default). */
  brand?: OrgBrand | null;
}) {
  return (
    <PortalFrame
      brand={
        <BrandLogo
          brand={brand}
          href="/investor-portal"
          subtitle="Investor portal"
          title="Arconique Development OS"
          fallback={<Logo href="/investor-portal" subtitle="Investor portal" title="Arconique Development OS" />}
        />
      }
      personName={ctx.name}
      personMeta={ctx.investorCode}
      initials={ctx.initials}
      sections={investorSections(getPortalStrings(ctx.reportingLanguage))}
      footer={<BrandFooter brand={brand} />}
      banner={
        ctx.isImpersonating ? (
          <div className="portal-viewing">
            <span>
              <strong>Investor view.</strong> You are looking at the portal as {ctx.name}.
            </span>
            <form action={stopImpersonatingInvestor}>
              <button type="submit">Back to operator view</button>
            </form>
          </div>
        ) : null
      }
    >
      {children}
    </PortalFrame>
  );
}
