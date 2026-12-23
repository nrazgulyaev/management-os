import type { MetadataRoute } from "next";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { orgBookingSites } from "@/lib/db/schema/booking-site";
import { langUrl } from "@/features/booking-site/page-helpers";
import { SITE_LANGS } from "@/features/booking-site/pure";
import { listedVillas } from "@/features/booking-site/services";
import { getWorkTools } from "@/features/workspace/tools";

export const dynamic = "force-dynamic";

/** Served at /book/sitemap.xml: only sites that are on and asked to be shown by search engines. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const db = getDb();
  if (!db) return [];
  const sites = await db.select().from(orgBookingSites).where(eq(orgBookingSites.indexing, true)).limit(500);
  const out: MetadataRoute.Sitemap = [];
  for (const site of sites) {
    if (!(await getWorkTools(site.organizationId)).bookingSite) continue;
    const villas = await listedVillas(site);
    for (const path of [`/book/${site.slug}`, ...villas.map((v) => `/book/${site.slug}/villa/${v.id}`)]) {
      out.push({
        url: langUrl(path, site, site.defaultLanguage as (typeof SITE_LANGS)[number]),
        alternates: { languages: Object.fromEntries(SITE_LANGS.map((l) => [l, langUrl(path, site, l)])) },
      });
    }
  }
  return out;
}
