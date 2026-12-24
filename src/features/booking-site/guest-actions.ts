"use server";

/** Public actions of the booking site: no session, everything is checked against the site or the hold token. */

import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { bookingOffers } from "@/lib/db/schema/booking-site";
import { getHoldByTokenHash } from "@/features/direct-booking/services";
import { startStayPayment } from "@/features/direct-booking/stay-payments";
import type { StartStayPayment } from "@/features/direct-booking/stay-payment-types";
import { hashHoldToken } from "@/features/direct-booking/token";
import { createOfferHold, createSiteHold } from "./hold";
import { asLang } from "./pure";
import { getPublicSite, offerState, siteLang } from "./services";

async function visitor() {
  const h = await headers();
  return { ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip"), userAgent: h.get("user-agent") };
}

async function remember(lang: string) {
  (await cookies()).set("book_lang", lang, { path: "/book", maxAge: 60 * 60 * 24 * 30, sameSite: "lax" });
}

const text = (f: FormData, key: string) => String(f.get(key) ?? "").slice(0, 200);

/** The "Continue to booking" button of a villa page or an offer. */
export async function bookStayAction(form: FormData): Promise<void> {
  const slug = text(form, "slug");
  const site = await getPublicSite(slug);
  if (!site) notFound();
  const lang = siteLang(site, form.get("lang"));
  const offer = text(form, "offer");
  const guests = Number(text(form, "guests"));
  const villaId = text(form, "villaId");
  const checkIn = text(form, "in");
  const checkOut = text(form, "out");
  const coupon = text(form, "coupon").trim();
  const who = await visitor();
  const result = offer
    ? await createOfferHold(site, { token: offer, guests }, who)
    : await createSiteHold(site, { villaId, checkIn, checkOut, guests, coupon }, who);
  if (result.ok) {
    await remember(lang);
    redirect(`/book/hold/${result.token}?lang=${lang}`);
  }
  const back = offer
    ? `/book/${site.slug}/offer/${encodeURIComponent(offer)}?`
    : `/book/${site.slug}/villa/${encodeURIComponent(villaId)}?${new URLSearchParams({ in: checkIn, out: checkOut, guests: String(guests), ...(coupon ? { coupon } : {}) })}&`;
  redirect(`${back}lang=${lang}&problem=${result.problem}`);
}

export async function payStayAction(input: { token: string; lang: string }): Promise<StartStayPayment> {
  const token = typeof input?.token === "string" ? input.token : "";
  const hold = token ? await getHoldByTokenHash(hashHoldToken(token)) : null;
  if (!hold) return { ok: false, error: "This booking link does not work." };
  if (hold.offerId && hold.organizationId) {
    const db = requireDb();
    const [offer] = await db
      .select()
      .from(bookingOffers)
      .where(and(eq(bookingOffers.id, hold.offerId), eq(bookingOffers.organizationId, hold.organizationId)));
    const state = offer ? await offerState(db, offer) : "revoked";
    if (state === "revoked" || state === "expired") return { ok: false, error: "offer_over" };
  }
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const lang = asLang(input.lang) ?? "en";
  await remember(lang);
  return startStayPayment({ token, returnUrl: `${proto}://${host}/book/hold/${token}/payment?lang=${lang}`, lang });
}
