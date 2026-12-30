import "server-only";

import type { Metadata } from "next";
import { platformOrigin } from "@/lib/platform-hosts";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { OUR_PHOTO, SITE_LANGS, type SiteLang } from "./pure";
import type { PublicSite } from "./services";

/** One public address for search engines, whatever host served the page. */
export const siteOrigin = () => platformOrigin("subscription");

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
  page: { title: string; /** Title of the card in a chat, without the company's name. */ cardTitle?: string; description?: string | null; image?: string | null; neverIndex?: boolean },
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
    openGraph: { title: page.cardTitle ?? page.title, description, siteName: site.title, images: page.image ? [previewImage(page.image)] : [], type: "website" },
    twitter: { card: page.image ? "summary_large_image" : "summary" },
    // The name under the icon when a guest puts the site on the Home Screen.
    appleWebApp: { capable: true, statusBarStyle: "default", title: site.title },
    manifest: null,
  };
}

/** The size chat apps and social networks ask for; originals can be too heavy for them. */
const previewImage = (url: string) => (OUR_PHOTO.test(url) ? `${siteOrigin()}/_next/image?url=${encodeURIComponent(url)}&w=1200&q=75` : url);

/** JSON for a script tag: nothing typed by a person can close it. */
export const jsonLd = (data: unknown) => ({ __html: JSON.stringify(data).replace(/</g, "\\u003c") });

export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
