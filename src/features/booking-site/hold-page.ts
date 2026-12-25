import "server-only";

/** Company, language and prices behind a booking page opened by its hold token. */

import { cache } from "react";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { orgBookingSites } from "@/lib/db/schema/booking-site";
import { getHoldTokenBranding } from "@/lib/branding/branding-queries";
import { getHoldByTokenHash } from "@/features/direct-booking/services";
import { hashHoldToken } from "@/features/direct-booking/token";
import { getWorkTools } from "@/features/workspace/tools";
import { siteText } from "./i18n";
import { asLang, heldTerms, priceParts, type SiteLang } from "./pure";

export const holdPage = cache(async (token: string, asked?: string | string[]) => {
  const db = getDb();
  const hold = db && token.length <= 256 ? await getHoldByTokenHash(hashHoldToken(token)) : null;
  const [site] = hold?.organizationId ? await db!.select().from(orgBookingSites).where(eq(orgBookingSites.organizationId, hold.organizationId)).limit(1) : [];
  const live = site && (await getWorkTools(site.organizationId)).bookingSite ? site : null;
  const saved = (await cookies()).get("book_lang")?.value;
  const lang: SiteLang = asLang(asked) ?? asLang(saved) ?? asLang(site?.defaultLanguage) ?? "en";
  const brand = await getHoldTokenBranding(token);
  return {
    hold,
    lang,
    t: siteText(lang),
    brand: live && !brand.isCustom ? { ...brand, displayName: live.title } : brand,
    name: live?.title ?? brand.displayName,
    siteHref: live ? `/book/${live.slug}?lang=${lang}` : null,
    contactPhone: live?.contactPhone ?? null,
    contactWhatsapp: live?.contactWhatsapp ?? null,
    contactEmail: live?.contactEmail ?? (brand.isCustom ? brand.supportEmail : null),
    price: hold ? priceParts(hold.quoteSnapshotJson, hold.totalMinor) : null,
    terms: hold ? heldTerms(hold.quoteSnapshotJson) : null,
  };
});
