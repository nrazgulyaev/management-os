"use server";

/** The company's side of its booking site: settings, coupons, offers, payment rules. */

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { orgBookingPayments } from "@/lib/db/schema/booking-payments";
import { bookingCoupons, bookingOffers, orgBookingSites } from "@/lib/db/schema/booking-site";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { baliDate } from "@/features/availability/villa-availability";
import { rateToScaled } from "@/features/direct-booking/stay-payment-pure";
import { hashHoldToken } from "@/features/direct-booking/token";
import { siteOf, villaChoices } from "./admin-queries";
import { isIsoDate, parseAmount, slugProblem, stayProblem } from "./pure";
import { loadVillas, normalizeCode, offerPath, offerToken, quoteVillas } from "./services";

export type SiteFormState = { ok?: string; error?: string; link?: string } | null;

const PAGE = "/dashboard/direct-bookings";
const s = (f: FormData, key: string) => String(f.get(key) ?? "").trim();
const optional = (f: FormData, key: string, max = 120) => s(f, key).slice(0, max) || null;
const date = (f: FormData, key: string) => (isIsoDate(s(f, key)) ? s(f, key) : null);

async function actor(permission: string) {
  const ctx = await requirePermission(permission);
  return { organizationId: await requireOrgId(), by: ctx.appUser?.id ?? null };
}

/** Villa ids of a form that really are this company's. */
async function ownVillas(organizationId: string, f: FormData): Promise<string[]> {
  const asked = f.getAll("villaIds").map(String);
  const mine = new Set((await villaChoices(organizationId)).map((v) => v.id));
  return [...new Set(asked.filter((id) => mine.has(id)))];
}

export async function saveSiteAction(_prev: SiteFormState, f: FormData): Promise<SiteFormState> {
  const { organizationId, by } = await actor("direct_booking.manage");
  const slug = s(f, "slug").toLowerCase();
  const bad = slugProblem(slug);
  if (bad) return { error: bad };
  const title = s(f, "title").slice(0, 80);
  if (!title) return { error: "Give the site a title: your company name is fine." };
  const email = optional(f, "contactEmail", 160);
  if (email && !z.string().email().safeParse(email).success) return { error: "The contact email does not look like an address." };
  const dueDays = s(f, "balanceDueDays");
  if (dueDays && !(/^\d{1,3}$/.test(dueDays) && Number(dueDays) <= 365)) return { error: "Days before check-in is a whole number from 0 to 365, or empty." };
  const db = requireDb();
  const [taken] = await db.select({ org: orgBookingSites.organizationId }).from(orgBookingSites).where(and(eq(orgBookingSites.slug, slug), ne(orgBookingSites.organizationId, organizationId))).limit(1);
  const takenMessage = { error: "That address is already used. Choose another." };
  if (taken) return takenMessage;
  const before = await siteOf(organizationId);
  const row = {
    slug,
    title,
    intro: Object.fromEntries((["en", "ru", "id"] as const).map((l) => [l, s(f, `intro_${l}`).slice(0, 1000)]).filter(([, v]) => v)),
    defaultLanguage: ["en", "ru", "id"].includes(s(f, "defaultLanguage")) ? s(f, "defaultLanguage") : "en",
    contactEmail: email,
    contactPhone: optional(f, "contactPhone", 40),
    contactWhatsapp: optional(f, "contactWhatsapp", 40),
    indexing: f.get("indexing") === "on",
    villaIds: await ownVillas(organizationId, f),
    balanceDueDays: dueDays ? Number(dueDays) : null,
    updatedBy: by,
    updatedAt: new Date(),
  };
  try {
    await db.insert(orgBookingSites).values({ organizationId, ...row }).onConflictDoUpdate({ target: orgBookingSites.organizationId, set: row });
  } catch (e) {
    // Another company took the address a moment ago.
    if (String((e as { cause?: unknown }).cause ?? e).includes("slug")) return takenMessage;
    throw e;
  }
  await recordAuditEvent({
    organizationId,
    actorUserId: by,
    action: "booking_site.save",
    entityType: "organization",
    entityId: organizationId,
    before: before ? { slug: before.slug, indexing: before.indexing, villas: before.villaIds.length, balanceDueDays: before.balanceDueDays } : undefined,
    after: { slug, indexing: row.indexing, villas: row.villaIds.length, balanceDueDays: row.balanceDueDays },
  });
  revalidatePath(`${PAGE}/site`);
  return { ok: "Saved." };
}

export async function saveCouponAction(_prev: SiteFormState, f: FormData): Promise<SiteFormState> {
  const { organizationId, by } = await actor("direct_booking.manage");
  const code = normalizeCode(s(f, "code"));
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) return { error: "The code takes 3 to 40 Latin letters, digits, hyphens or underscores." };
  const kind = s(f, "kind") === "fixed" ? "fixed" : "percent";
  const percent = kind === "percent" ? Number(s(f, "percent")) : null;
  if (percent !== null && !(Number.isInteger(percent) && percent >= 1 && percent <= 99)) return { error: "Percent off is a whole number from 1 to 99." };
  const amountMinor = kind === "fixed" ? parseAmount(s(f, "amount")) : null;
  const currency = kind === "fixed" ? s(f, "currency").toUpperCase() : null;
  if (kind === "fixed" && (amountMinor === null || !/^[A-Z]{3}$/.test(currency!))) return { error: "Type the amount off and its currency, for example 500000 and IDR." };
  const [validFrom, validUntil, stayFrom, stayTo] = [date(f, "validFrom"), date(f, "validUntil"), date(f, "stayFrom"), date(f, "stayTo")];
  if ((validFrom && validUntil && validUntil < validFrom) || (stayFrom && stayTo && stayTo < stayFrom)) return { error: "An end date is before its start date." };
  const minNights = Math.max(1, Math.min(60, Math.trunc(Number(s(f, "minNights"))) || 1));
  const maxUses = s(f, "maxUses") ? Math.trunc(Number(s(f, "maxUses"))) : null;
  if (maxUses !== null && !(maxUses >= 1 && maxUses <= 100000)) return { error: "The limit of uses is 1 or more, or empty for no limit." };

  const [row] = await requireDb()
    .insert(bookingCoupons)
    .values({ organizationId, code, kind, percent, amountMinor, currency, validFrom, validUntil, stayFrom, stayTo, minNights, maxUses, villaIds: await ownVillas(organizationId, f), createdBy: by })
    .onConflictDoNothing()
    .returning({ id: bookingCoupons.id });
  if (!row) return { error: "You already have a coupon with this code." };
  await recordAuditEvent({ organizationId, actorUserId: by, action: "booking_site.coupon.create", entityType: "booking_coupon", entityId: row.id, after: { code, kind, percent, amountMinor, currency, maxUses } });
  revalidatePath(`${PAGE}/coupons`);
  return { ok: `${code} is ready.` };
}

export async function setCouponActiveAction(input: { id: string; active: boolean }): Promise<{ ok: boolean; error?: string }> {
  const { organizationId, by } = await actor("direct_booking.manage");
  const id = z.string().uuid().safeParse(input?.id);
  if (!id.success) return { ok: false, error: "Coupon not found." };
  const [row] = await requireDb()
    .update(bookingCoupons)
    .set({ active: input.active === true })
    .where(and(eq(bookingCoupons.id, id.data), eq(bookingCoupons.organizationId, organizationId)))
    .returning({ id: bookingCoupons.id });
  if (!row) return { ok: false, error: "Coupon not found." };
  await recordAuditEvent({ organizationId, actorUserId: by, action: "booking_site.coupon.set_active", entityType: "booking_coupon", entityId: row.id, after: { active: input.active === true } });
  revalidatePath(`${PAGE}/coupons`);
  return { ok: true };
}

export async function createOfferAction(_prev: SiteFormState, f: FormData): Promise<SiteFormState> {
  const { organizationId, by } = await actor("direct_booking.manage");
  const site = await siteOf(organizationId);
  if (!site) return { error: "Set up the booking site first: the link lives on it." };
  const villaId = s(f, "villaId");
  const choice = (await villaChoices(organizationId)).find((v) => v.id === villaId);
  if (!choice) return { error: "Villa not found." };
  if (!choice.currency) return { error: "This villa has no price rules yet. Set its price first." };
  const [checkIn, checkOut, expiresOn] = [s(f, "checkIn"), s(f, "checkOut"), s(f, "expiresOn")];
  const today = baliDate();
  if (stayProblem(checkIn, checkOut, today)) return { error: "Check the dates: arrival today or later, departure after it, up to 60 nights." };
  if (!isIsoDate(expiresOn) || expiresOn < today || expiresOn > checkIn) return { error: "The last day of the offer is from today up to the arrival day." };
  const priceMinor = parseAmount(s(f, "price"));
  if (priceMinor === null) return { error: "Type the price of the whole stay, above zero." };
  const [villa] = await loadVillas(organizationId, [villaId]);
  const stay = villa ? (await quoteVillas(organizationId, [villa], checkIn, checkOut, { ignoreStayLimits: true })).get(villaId) : null;
  if (!stay?.available) return { error: "The villa is not free for all these nights." };

  const id = randomUUID();
  await requireDb()
    .insert(bookingOffers)
    .values({ id, organizationId, villaId, checkIn, checkOut, priceMinor, currency: choice.currency, expiresOn, tokenHash: hashHoldToken(offerToken(id)), createdBy: by });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "booking_site.offer.create", entityType: "booking_offer", entityId: id, after: { villaId, checkIn, checkOut, priceMinor, currency: choice.currency, expiresOn, listMinor: stay.totalMinor } });
  revalidatePath(`${PAGE}/offers`);
  return { ok: "Offer created. Send the guest this link.", link: offerPath(site.slug, id) };
}

export async function revokeOfferAction(input: { id: string }): Promise<{ ok: boolean; error?: string }> {
  const { organizationId, by } = await actor("direct_booking.manage");
  const id = z.string().uuid().safeParse(input?.id);
  if (!id.success) return { ok: false, error: "Offer not found." };
  const [row] = await requireDb()
    .update(bookingOffers)
    .set({ revokedAt: new Date() })
    .where(and(eq(bookingOffers.id, id.data), eq(bookingOffers.organizationId, organizationId), isNull(bookingOffers.revokedAt)))
    .returning({ id: bookingOffers.id });
  if (!row) return { ok: false, error: "Offer not found or already withdrawn." };
  await recordAuditEvent({ organizationId, actorUserId: by, action: "booking_site.offer.revoke", entityType: "booking_offer", entityId: row.id });
  revalidatePath(`${PAGE}/offers`);
  return { ok: true };
}

export async function savePaymentRulesAction(_prev: SiteFormState, f: FormData): Promise<SiteFormState> {
  const { organizationId, by } = await actor("payments.manage");
  const chargeMode = s(f, "chargeMode") === "deposit" ? "deposit" : "full";
  const depositPercent = Number(s(f, "depositPercent") || 30);
  const paymentWindowMinutes = Number(s(f, "paymentWindowMinutes") || 60);
  if (!(Number.isInteger(depositPercent) && depositPercent >= 1 && depositPercent <= 100)) return { error: "The deposit is a whole percent from 1 to 100." };
  if (!(Number.isInteger(paymentWindowMinutes) && paymentWindowMinutes >= 30 && paymentWindowMinutes <= 1440)) return { error: "The payment link lives from 30 to 1440 minutes." };
  const usdToIdr = s(f, "usdToIdr").replace(/[\s,]/g, "") || null;
  if (usdToIdr && !(rateToScaled(usdToIdr) && Number(usdToIdr) >= 1000 && Number(usdToIdr) <= 100000)) return { error: "Type how many rupiah one dollar is, for example 16250, or leave it empty." };
  const row = { chargeMode, depositPercent, paymentWindowMinutes, usdToIdr, updatedBy: by, updatedAt: new Date() };
  await requireDb().insert(orgBookingPayments).values({ organizationId, ...row }).onConflictDoUpdate({ target: orgBookingPayments.organizationId, set: row });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "booking_site.payment_rules.save", entityType: "organization", entityId: organizationId, after: { chargeMode, depositPercent, paymentWindowMinutes, usdToIdr } });
  revalidatePath(`${PAGE}/site`);
  return { ok: "Saved." };
}
