import * as React from "react";
import Link from "next/link";
import { LifeBuoy } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { BrandFooter, BrandLogo } from "@/components/branding/org-branding";
import { accentCssVars, type OrgBrand } from "@/lib/branding/branding-pure";
import { StayTabBar } from "@/components/stay/stay-tabbar";
import { stayDay } from "@/lib/stay-dates";

/**
 * The guest cabinet a guest opens from a personal link: header with the villa
 * and a Help button, the page, five tabs at the bottom. `basePath` is
 * `/stay/<token>` or `/stay/demo`.
 *
 * Client-safe: the brand is passed in. Server pages use <StayShell>, which
 * resolves it from the stay token.
 */
export function StayShellFrame({
  children,
  villaName,
  dates,
  basePath,
  brand,
}: {
  children: React.ReactNode;
  villaName?: string;
  dates?: string;
  basePath: string;
  brand: OrgBrand;
}) {
  const when = dates?.replace(/\d{4}-\d{2}-\d{2}/g, stayDay).replace("→", "to").split(" · ")[0];
  const line = [villaName, when].filter(Boolean).join(", ") || "Guest stay";
  return (
    <div
      data-product="management"
      data-surface="stay"
      className="stay"
      style={brand.isCustom ? (accentCssVars(brand.accentHex) as React.CSSProperties) : undefined}
    >
      <header className="stay-top">
        <div>
          <BrandLogo brand={brand} href={basePath} subtitle={line} title="Arconique" fallback={<Logo href={basePath} subtitle={line} title="Your stay" />} />
          <Link href={`${basePath}/emergency`} className="btn stay-help">
            <LifeBuoy size={18} aria-hidden="true" /> Help
          </Link>
        </div>
      </header>
      <main>
        {basePath === "/stay/demo" && <p className="stay-demo">Example stay with sample data. Nothing you do here is sent.</p>}
        {children}
      </main>
      <BrandFooter brand={brand} />
      <StayTabBar basePath={basePath} />
    </div>
  );
}
