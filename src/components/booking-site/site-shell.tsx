import * as React from "react";
import Link from "next/link";
import { BrandFooter, OrgBrandingScope } from "@/components/branding/org-branding";
import { siteText } from "@/features/booking-site/i18n";
import { SITE_LANGS, type SiteLang } from "@/features/booking-site/pure";
import { FramedPageLink, MarkFramed } from "./framed";
import type { OrgBrand } from "@/lib/branding/branding-pure";

export interface SiteContact {
  email: string | null;
  phone?: string | null;
  whatsapp?: string | null;
}

/** The company's own frame: its name, three languages, its contacts. */
export function SiteShell({
  brand,
  name,
  homeHref,
  lang,
  langHref,
  contact,
  wide = false,
  children,
}: {
  brand: OrgBrand;
  name: string;
  homeHref: string | null;
  lang: SiteLang;
  /** This page in another language. */
  langHref: (l: SiteLang) => string;
  contact?: SiteContact | null;
  wide?: boolean;
  children: React.ReactNode;
}) {
  const t = siteText(lang);
  const width = wide ? "max-w-[1080px]" : "max-w-[640px]";
  const mark = brand.logoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- company-supplied logo URL of any host
    <img src={brand.logoUrl} alt={name} className="h-8 w-auto max-w-[180px] object-contain" />
  ) : (
    <span className="text-display text-lg font-medium text-ink truncate">{name}</span>
  );
  const contacts = [
    contact?.email && { label: t.footer.email, text: contact.email, href: `mailto:${contact.email}` },
    contact?.phone && { label: t.footer.phone, text: contact.phone, href: `tel:${contact.phone.replace(/[^+\d]/g, "")}` },
    contact?.whatsapp && { label: t.footer.whatsapp, text: contact.whatsapp, href: `https://wa.me/${contact.whatsapp.replace(/\D/g, "")}` },
  ].filter((c): c is { label: string; text: string; href: string } => Boolean(c));
  return (
    <OrgBrandingScope brand={brand}>
      <div data-product="management" lang={lang} className="min-h-screen bg-canvas text-ink flex flex-col">
        <MarkFramed />
        <header className="border-b border-line-soft">
          <div className={`${width} mx-auto w-full flex items-center justify-between gap-3 px-4 h-16`}>
            {homeHref ? (
              <Link href={homeHref} className="not-framed min-w-0">
                {mark}
              </Link>
            ) : (
              <span className="not-framed min-w-0">{mark}</span>
            )}
            <FramedPageLink label={t.widget.openPage} />
            <nav className="flex gap-1 shrink-0" aria-label="Language">
              {SITE_LANGS.map((l) => (
                <Link
                  key={l}
                  href={langHref(l)}
                  hrefLang={l}
                  aria-current={l === lang ? "true" : undefined}
                  title={siteText(l).langName}
                  className={`px-2 py-1 rounded-full text-xs uppercase ${l === lang ? "bg-accent text-ink-inverse" : "text-ink-tertiary hover:text-ink"}`}
                >
                  {l}
                </Link>
              ))}
            </nav>
          </div>
        </header>
        <div className={`${width} mx-auto w-full px-4 py-6 pb-28 flex-1 min-w-0`}>{children}</div>
        {contacts.length > 0 && (
          <footer className="border-t border-line-soft">
            <div className={`${width} mx-auto w-full px-4 py-5 flex flex-col gap-1 text-sm text-ink-secondary`}>
              <span className="text-[11px] uppercase tracking-widest text-ink-tertiary">{t.footer.contact}</span>
              {contacts.map((c) => (
                <a key={c.href} href={c.href} className="break-all hover:text-ink">
                  {c.label}: {c.text}
                </a>
              ))}
            </div>
          </footer>
        )}
        <BrandFooter brand={brand} />
      </div>
    </OrgBrandingScope>
  );
}

/** A fixed bar on phones, so the next step is always under the thumb. */
export function ActionBar({ children }: { children: React.ReactNode }) {
  return <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t border-line-soft bg-surface px-4 py-3 flex items-center justify-between gap-3">{children}</div>;
}
