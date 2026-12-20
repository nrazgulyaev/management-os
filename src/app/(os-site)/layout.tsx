import type { Metadata } from "next";
import type { ReactNode } from "react";
import { OS_SITE_ORIGIN } from "@/lib/os-site/metadata";
import { OsHeader } from "@/components/os-site/os-header";
import { OsFooter } from "@/components/os-site/os-footer";
import "./os-site.css";

/**
 * os.arconique.com — marketing site for Arconique OS (2026-12 redesign).
 * Own chrome + design system scoped under `.osx`
 * (see docs/OS-LANDINGS-SITEMAP.md). The app surfaces never load this.
 */
/** Overrides the root "· Arconique Management OS" suffix for the marketing site. */
export const metadata: Metadata = {
  metadataBase: new URL(OS_SITE_ORIGIN),
  title: { template: "%s · Arconique OS", default: "Arconique OS" },
};

export default function OsSiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="osx">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] osx-btn osx-btn-dark osx-btn-sm">
        Skip to content
      </a>
      <OsHeader />
      <main id="main">{children}</main>
      <OsFooter />
    </div>
  );
}
