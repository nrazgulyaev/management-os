import type { Metadata } from "next";
import type { ReactNode } from "react";
import { OS_SITE_ORIGIN } from "@/lib/os-site/metadata";
import { OsChrome } from "@/components/os-site/os-chrome";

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
  return <OsChrome>{children}</OsChrome>;
}
