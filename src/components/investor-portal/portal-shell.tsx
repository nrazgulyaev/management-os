import * as React from "react";
import type { PortalStrings } from "@/lib/investor-portal/translations";
import type { PortalSection } from "@/components/layout/portal-frame";

/**
 * Investor portal navigation: six sections in the top bar, the pages of the
 * open section in a second row. One menu for the whole portal — before
 * 2026-12-24 half of the pages drew a second sidebar inside the first shell.
 */
export function investorSections(strings: PortalStrings): PortalSection[] {
  return [
    {
      label: strings.navDashboard,
      items: [
        { href: "/investor-portal", label: "Overview", exact: true },
        { href: "/investor-portal/dashboard", label: "Your position" },
        { href: "/investor-portal/requests", label: "My requests" },
        { href: "/investor-portal/wallet", label: strings.navWallet, hidden: true },
      ],
    },
    {
      label: "Capital",
      items: [
        { href: "/investor-portal/capital", label: "Capital ledger" },
        { href: "/investor-portal/commitments", label: strings.navCommitments },
        { href: "/investor-portal/capital-calls", label: "Capital calls" },
        { href: "/investor-portal/statements", label: "Capital statement" },
      ],
    },
    {
      label: "Returns",
      items: [
        { href: "/investor-portal/distributions", label: strings.navDistributions },
        { href: "/investor-portal/nav", label: "Net asset value" },
        { href: "/investor-portal/forecasts", label: "Forecasts" },
      ],
    },
    {
      label: "Projects",
      items: [
        { href: "/investor-portal/construction", label: "Construction" },
        { href: "/investor-portal/costs", label: "Project costs" },
        { href: "/investor-portal/updates", label: "Quarterly updates" },
        { href: "/investor-portal/q4-brief", label: "Quarter brief" },
      ],
    },
    {
      label: strings.navDocuments,
      items: [
        { href: "/investor-portal/documents", label: strings.navDocuments },
        { href: "/investor-portal/data-room", label: "Data room" },
        { href: "/investor-portal/esign", label: "Signing", hidden: true },
      ],
    },
    {
      label: strings.navProfile,
      items: [
        { href: "/investor-portal/profile", label: strings.navProfile },
        { href: "/investor-portal/verification", label: "Verification" },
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
