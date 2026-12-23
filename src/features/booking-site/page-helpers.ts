import "server-only";

import type { Metadata } from "next";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { SITE_LANGS, type SiteLang } from "./pure";
import type { PublicSite } from "./services";

/** One public address for search engines, whatever host served the page. */
export const siteOrigin = () => `https://${process.env.NEXT_PUBLIC_OS_HOST || "subscription.arconique.com"}`;

export const langUrl = (path: string, site: { defaultLanguage: string }, lang: SiteLang) =>
  `${siteOrigin()}${path}${lang === site.defaultLanguage ? "" : `?lang=${lang}`}`;

export async function siteBrand(site: PublicSite) {
  const brand = await getOrgBranding(site.organizationId);
  return { ...brand, displayName: brand.isCustom ? brand.displayName : site.title };
}

export function siteMetadata(
  site: PublicSite,
  lang: SiteLang,
  path: string,
  page: { title: string; description?: string | null; image?: string | null; neverIndex?: boolean },
): Metadata {
  const index = site.indexing && !site.preview && !page.neverIndex;
  const description = page.description?.replace(/\s+/g, " ").slice(0, 200) || undefined;
  return {
    title: { absolute: page.title },
    description,
    robots: { index, follow: index },
    alternates: index
      ? {
          canonical: langUrl(path, site, lang),
          languages: {
            ...Object.fromEntries(SITE_LANGS.map((l) => [l, langUrl(path, site, l)])),
            "x-default": langUrl(path, site, site.defaultLanguage as SiteLang),
          },
        }
      : undefined,
    openGraph: { title: page.title, description, siteName: site.title, images: page.image ? [page.image] : [], type: "website" },
    manifest: null,
  };
}

/** JSON for a script tag: nothing typed by a person can close it. */
export const jsonLd = (data: unknown) => ({ __html: JSON.stringify(data).replace(/</g, "\\u003c") });

export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
