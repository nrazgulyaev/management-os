import * as React from "react";
import type { PortalStrings } from "@/lib/investor-portal/translations";
import type { PortalSection } from "@/components/layout/portal-frame";

/**
 * Investor portal navigation: six sections in the top bar, the pages of the
 * open section in a second row. One menu for the whole portal — before
 * 2026-12-24 half of the pages drew a second sidebar inside the first shell.
 */
export function investorSections(strings: PortalStrings): PortalSection[] {
  const p = "/investor-portal";
  return [
    {
      label: strings.navDashboard,
      items: [
        { href: p, label: "Overview", exact: true },
        { href: `${p}/dashboard`, label: "Your position" },
        { href: `${p}/requests`, label: "My requests" },
        { href: `${p}/wallet`, label: strings.navWallet, hidden: true },
      ],
    },
    {
      label: "Capital",
      items: [
        { href: `${p}/capital`, label: "Capital ledger" },
        { href: `${p}/commitments`, label: strings.navCommitments },
        { href: `${p}/capital-calls`, label: "Capital calls" },
        { href: `${p}/statements`, label: "Capital statement" },
      ],
    },
    {
      label: "Returns",
      items: [
        { href: `${p}/distributions`, label: strings.navDistributions },
        { href: `${p}/nav`, label: "Net asset value" },
        { href: `${p}/forecasts`, label: "Forecasts" },
      ],
    },
    {
      label: "Projects",
      items: [
        { href: `${p}/construction`, label: "Construction" },
        { href: `${p}/costs`, label: "Project costs" },
        { href: `${p}/updates`, label: "Quarterly updates" },
        { href: `${p}/q4-brief`, label: "Quarter brief" },
      ],
    },
    {
      label: strings.navDocuments,
      items: [
        { href: `${p}/documents`, label: strings.navDocuments },
        { href: `${p}/data-room`, label: "Data room" },
        { href: `${p}/esign`, label: "Signing", hidden: true },
      ],
    },
    {
      label: strings.navProfile,
      items: [
        { href: `${p}/profile`, label: strings.navProfile },
        { href: `${p}/verification`, label: "Verification" },
      ],
    },
  ];
}

/**
 * Page wrapper used by the detailed investor pages. The menu, investor name
 * and footer come from <InvestorShell> in the layout; this only frames the
 * content, so the identity props are accepted but no longer drawn twice.
 */
export function PortalShell({
  children,
}: {
  strings: PortalStrings;
  investorName: string;
  investorCode: string;
  pageTitle?: string;
  children: React.ReactNode;
}) {
  return <div className="portal-page">{children}</div>;
}
