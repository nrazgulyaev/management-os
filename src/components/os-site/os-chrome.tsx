import type { ReactNode } from "react";
import { OsHeader } from "./os-header";
import { MenuCloser } from "./menu-closer";
import { OsFooter } from "./os-footer";
import "@/app/(os-site)/os-site.css";

/** Header, footer and design system of os.arconique.com around any page. */
export function OsChrome({ children }: { children: ReactNode }) {
  return (
    <div className="osx">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] osx-btn osx-btn-dark osx-btn-sm">
        Skip to content
      </a>
      <OsHeader />
      <MenuCloser />
      <main id="main">{children}</main>
      <OsFooter />
    </div>
  );
}
