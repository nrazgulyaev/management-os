import * as React from "react";
import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { accentCssVars, footerLines, type OrgBrand } from "@/lib/branding/branding-pure";

/**
 * White-label scope for EXTERNAL surfaces. Sets the accent CSS variables on a
 * `display: contents` wrapper so every existing component that reads
 * var(--accent) / bg-accent / text-accent inherits the org colour — no component
 * rewrites. With no custom accent it renders children unchanged (default look).
 * Pure + client-safe: the brand object is resolved server-side from the
 * viewer's own org (never from a query param).
 */
export function OrgBrandingScope({
  brand,
  children,
}: {
  brand: OrgBrand;
  children: React.ReactNode;
}) {
  const vars = accentCssVars(brand.accentHex);
  if (!brand.isCustom) return <>{children}</>;
  return (
    <div
      data-white-label="on"
      style={{ display: "contents", ...(vars as React.CSSProperties) }}
    >
      {children}
    </div>
  );
}

/** Header brand: org logo + display name when branded, else the stock Arconique Logo. */
export function BrandLogo({
  brand,
  href,
  subtitle,
  title,
  fallback,
}: {
  brand?: OrgBrand | null;
  href: string;
  subtitle: string;
  title: string;
  fallback: React.ReactNode;
}) {
  if (!brand || !brand.isCustom || (!brand.logoUrl && brand.displayName === "Arconique")) {
    return <>{fallback}</>;
  }
  return (
    <Link
      href={href}
      aria-label={`${brand.displayName} ${title.replace(/^Arconique\s*/, "")}`.trim()}
      className="inline-flex items-center gap-2.5 text-ink hover:opacity-80 transition-opacity"
    >
      {brand.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- org-supplied public asset URL
        <img src={brand.logoUrl} alt="" className="h-8 w-auto max-w-[160px] object-contain" />
      ) : null}
      <span className="flex flex-col leading-none">
        <span className="text-display text-[15px] tracking-[0.02em] font-medium">
          {brand.displayName}
        </span>
        <span className="text-[9px] tracking-[0.22em] uppercase text-ink-tertiary mt-0.5">
          {subtitle}
        </span>
      </span>
    </Link>
  );
}

/** Footer with legal name, support contact and the optional "Powered by Arconique". */
export function BrandFooter({ brand }: { brand?: OrgBrand | null }) {
  if (!brand || !brand.isCustom) return null;
  return (
    <footer
      data-testid="brand-footer"
      className="mx-auto max-w-[1240px] px-6 md:px-8 py-6 text-[11px] text-ink-tertiary"
    >
      {footerLines(brand).map((l) => (
        <div key={l}>{l}</div>
      ))}
    </footer>
  );
}
