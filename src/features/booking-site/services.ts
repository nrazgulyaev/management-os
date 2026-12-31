import "server-only";

/**
 * The public booking site of one company: what is listed, what it costs, whether
 * it is free. No session here. Everything starts from the site's slug, and every
 * read is bound to that company.
 */

import { cache } from "react";
import { createHmac } from "node:crypto";
import { and, asc, eq, inArray, ne, notInArray, or, sql } from "drizzle-orm";
import { getDb, requireDb, rowsOf } from "@/lib/db/client";
import { bookingCoupons, bookingOffers, orgBookingSites, type BookingCoupon, type BookingOffer, type OrgBookingSite } from "@/lib/db/schema/booking-site";
import { villaListingProfiles, type ListingBed } from "@/lib/db/schema/channel-delivery";
import { projects, villas } from "@/lib/db/schema/projects";
import { villaPhotos } from "@/lib/db/schema/villa-photos";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { loadOccupancyFacts, type DbExecutor } from "@/features/availability/occupancy";
import { baliDate } from "@/features/availability/villa-availability";
import { loadVillaPricing, stayFromFacts } from "@/features/dynamic-pricing/services";
import { onlineCharge } from "@/features/direct-booking/stay-payments";
import { getWorkTools } from "@/features/workspace/tools";
import { resolveConnectionSecret } from "@/lib/secure-connection-credentials";
import { hashHoldToken } from "@/features/direct-booking/token";
import { readCoordinates, type LatLng } from "@/features/villas/geo";
import { listingOf, listingsOf, poolOf, poolStay, sitePools, takenNights } from "./pools";
import { asLang, couponDiscount, offerEndsAt, type CouponProblem, type SiteLang } from "./pure";

/** The site always sells the direct channel, whatever a request says. */
export const SITE_CHANNEL = "direct";

export interface PublicSite extends OrgBookingSite {
  /** A manager looking at their own switched-off site. Nothing can be booked. */
  preview: boolean;
}

async function ownManager(organizationId: string): Promise<boolean> {
  const ctx = await requirePermission("direct_booking.manage").catch(() => null);
  if (!ctx || ctx.mode === "demo" || !ctx.appUser) return false;
  return (await requireOrgId().catch(() => null)) === organizationId;
}

/** Pools of a company, read once per request. Inside a transaction use `sitePools(tx, ...)`. */
export const poolsOf = cache(async (organizationId: string) => {
  const db = getDb();
  return db ? sitePools(db, organizationId) : [];
});

/** Null = 404: unknown address, or switched off and the reader is not its manager. */
export const getPublicSite = cache(async (slug: string): Promise<PublicSite | null> => {
  const db = getDb();
  if (!db) return null;
  const [site] = await db.select().from(orgBookingSites).where(eq(orgBookingSites.slug, slug)).limit(1);
  if (!site) return null;
  const on = (await getWorkTools(site.organizationId)).bookingSite;
  if (!on && !(await ownManager(site.organizationId))) return null;
  // Listings from here on: villas of one pool are one listing.
  return { ...site, villaIds: listingsOf(await poolsOf(site.organizationId), site.villaIds), preview: !on };
});

export const siteLang = (site: Pick<OrgBookingSite, "defaultLanguage">, asked: unknown): SiteLang => asLang(asked) ?? asLang(site.defaultLanguage) ?? "en";
export const siteIntro = (site: OrgBookingSite, lang: SiteLang): string =>
  site.intro[lang]?.trim() || site.intro[siteLang(site, null)]?.trim() || "";

// ── villas ───────────────────────────────────────────────────────────────────

export interface SiteVilla {
  id: string;
  projectId: string;
  name: string;
  location: string | null;
  bedrooms: number;
  maxGuests: number | null;
  summary: string | null;
  description: string | null;
  amenities: string[];
  beds: ListingBed[];
  houseRules: string | null;
  checkInFrom: string | null;
  checkOutUntil: string | null;
  cancellationPolicy: string | null;
  freeCancelDays: number | null;
  coordinates: LatLng | null;
  photos: Array<{ url: string; caption: string | null }>;
  /** Identical villas sold as this one listing; 1 = this very villa. */
  sameVillas: number;
}

/** Listings of the company by villa id: a villa of a pool comes back as its pool. Ids of another company simply do not come back. */
export async function loadVillas(organizationId: string, ids: string[]): Promise<SiteVilla[]> {
  const db = getDb();
  if (!db || ids.length === 0) return [];
  const pools = await poolsOf(organizationId);
  const wanted = listingsOf(pools, ids);
  // The main villa may be out of service while the others are sold.
  const leads = wanted.filter((id) => poolOf(pools, id));
  const rentable = notInArray(villas.status, ["archived", "out_of_service"]);
  const rows = await db
    .select({ villa: villas, location: projects.location, card: villaListingProfiles })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .leftJoin(villaListingProfiles, and(eq(villaListingProfiles.villaId, villas.id), eq(villaListingProfiles.organizationId, organizationId)))
    .where(and(eq(projects.organizationId, organizationId), inArray(villas.id, wanted), leads.length > 0 ? or(rentable, inArray(villas.id, leads)) : rentable))
    .orderBy(asc(villas.name), asc(villas.unitCode));
  if (rows.length === 0) return [];
  const photos = await db
    .select({ villaId: villaPhotos.villaId, url: villaPhotos.url, caption: villaPhotos.caption })
    .from(villaPhotos)
    .where(and(inArray(villaPhotos.villaId, rows.map((r) => r.villa.id)), eq(villaPhotos.visibleToOwner, true), ne(villaPhotos.url, ""), ne(villaPhotos.kind, "floorplan")))
    .orderBy(sql`${villaPhotos.kind} <> 'hero'`, asc(villaPhotos.position), asc(villaPhotos.createdAt));
  return rows.map(({ villa, location, card }) => ({
    id: villa.id,
    sameVillas: poolOf(pools, villa.id)?.villaIds.length ?? 1,
    projectId: villa.projectId,
    name: poolOf(pools, villa.id)?.type.name || card?.title?.trim() || villa.name || villa.unitCode,
    location,
    bedrooms: villa.bedrooms,
    maxGuests: card?.maxGuests ?? null,
    summary: card?.summary ?? null,
    description: card?.description ?? null,
    amenities: card?.amenities ?? [],
    beds: card?.beds ?? [],
    houseRules: card?.houseRules ?? null,
    checkInFrom: card?.checkInFrom?.slice(0, 5) ?? null,
    checkOutUntil: card?.checkOutUntil?.slice(0, 5) ?? null,
    cancellationPolicy: card?.cancellationPolicy ?? null,
    freeCancelDays: card?.freeCancelDays ?? null,
    coordinates: readCoordinates(villa.coordinates),
    photos: photos.filter((p) => p.villaId === villa.id).map(({ url, caption }) => ({ url, caption })),
  }));
}

export const listedVillas = (site: OrgBookingSite) => loadVillas(site.organizationId, site.villaIds);

// ── price and availability ───────────────────────────────────────────────────

/** `villasFree`, `split`: only for a pool. `split` = every night has a free villa, but no villa has them all. */
export type SiteStay = ReturnType<typeof stayFromFacts> & { villasFree?: Record<string, number>; split?: boolean };

/**
 * Quotes for many listings over one window. Prices and stay rules of a pool are those
 * of its main villa, free nights those of all its villas. `window` = a calendar, not one stay.
 */
export async function quoteVillas(
  organizationId: string,
  list: Array<{ id: string; projectId: string }>,
  from: string,
  to: string,
  opts: { ignoreStayLimits?: boolean; window?: boolean } = {},
): Promise<Map<string, SiteStay | null>> {
  const db = getDb();
  if (!db || list.length === 0) return new Map();
  const pools = await poolsOf(organizationId);
  const ids = list.map((v) => v.id);
  const [pricing, facts] = await Promise.all([loadVillaPricing(list, organizationId, from, to), loadOccupancyFacts(db, ids, from, to)]);
  const today = baliDate();
  const pooled = new Map(
    await Promise.all(
      list.flatMap((v) => {
        const pool = poolOf(pools, v.id);
        return pool ? [poolStay(db, pool, from, to).then((s) => [v.id, s] as const)] : [];
      }),
    ),
  );
  return new Map(
    list.map((v) => {
      const own = pooled.get(v.id);
      const p = pricing.get(v.id);
      const stay = p?.bundle
        ? stayFromFacts({ checkIn: from, checkOut: to, today, channelKey: SITE_CHANNEL, bundle: p.bundle, settings: p.settings, facts: facts.get(v.id), ignoreStayLimits: opts.ignoreStayLimits, taken: own && takenNights(own, !opts.window) })
        : null;
      return [v.id, stay && own ? { ...stay, villasFree: own.free, split: !own.fits && Object.values(own.free).every((n) => n > 0) } : stay] as const;
    }),
  );
}

/** Villas of the pool that the guest can count on: the fewest free on any night of the stay. */
export const leastFree = (free: Record<string, number>) => Math.max(1, Math.min(...Object.values(free)));

export const fits = (v: Pick<SiteVilla, "maxGuests">, guests: number) => v.maxGuests === null || guests <= v.maxGuests;

export async function searchStays(site: OrgBookingSite, q: { checkIn: string; checkOut: string; guests: number }) {
  const all = await listedVillas(site);
  const roomy = all.filter((v) => fits(v, q.guests));
  const quotes = await quoteVillas(site.organizationId, roomy, q.checkIn, q.checkOut);
  const free = roomy.flatMap((villa) => {
    const stay = quotes.get(villa.id);
    return stay?.available && stay.totalMinor > 0n ? [{ villa, stay }] : [];
  });
  free.sort((a, b) => (a.stay.currency === b.stay.currency ? Number(a.stay.totalMinor - b.stay.totalMinor) : a.stay.currency.localeCompare(b.stay.currency)));
  return { free, listed: all.length, notFree: all.length - free.length };
}

// ── coupons ──────────────────────────────────────────────────────────────────

/** Uses that count: a live hold or a booked one. A cancelled or expired hold frees its use. */
export async function couponUses(executor: DbExecutor, couponIds: string[]): Promise<Map<string, number>> {
  if (couponIds.length === 0) return new Map();
  const rows = rowsOf<{ id: string; n: number }>(
    await executor.execute(sql`
      select coupon_id as id, count(*)::int as n from direct_booking_holds
      where coupon_id in (${sql.join(couponIds.map((id) => sql`${id}::uuid`), sql`, `)})
        and (status = 'converted' or (status = 'active' and expires_at > now()))
      group by coupon_id`),
  );
  return new Map(rows.map((r) => [r.id, r.n]));
}

export const normalizeCode = (code: string) => code.trim().toUpperCase().slice(0, 40);

export async function findCoupon(organizationId: string, code: string): Promise<BookingCoupon | null> {
  const [row] = await requireDb()
    .select()
    .from(bookingCoupons)
    .where(and(eq(bookingCoupons.organizationId, organizationId), eq(bookingCoupons.code, normalizeCode(code))))
    .limit(1);
  return row ?? null;
}

export async function applyCoupon(
  executor: DbExecutor,
  coupon: BookingCoupon | null,
  stay: { checkIn: string; checkOut: string; villaId: string; currency: string; totalMinor: bigint },
): Promise<{ discountMinor: bigint } | { problem: CouponProblem }> {
  if (!coupon) return { problem: "unknown" };
  const uses = (await couponUses(executor, [coupon.id])).get(coupon.id) ?? 0;
  // A coupon for one villa of a pool is a coupon for the pool.
  const pools = coupon.villaIds.length > 0 ? await sitePools(executor, coupon.organizationId) : [];
  return couponDiscount({ ...coupon, villaIds: listingsOf(pools, coupon.villaIds) }, { ...stay, villaId: listingOf(pools, stay.villaId), today: baliDate(), uses });
}

// ── what the guest would pay now ─────────────────────────────────────────────

export async function payPreview(organizationId: string, totalMinor: bigint, currency: string) {
  const online = await onlineCharge(organizationId, totalMinor, currency).catch(() => null);
  return online
    ? { nowMinor: online.dueNowMinor, laterMinor: totalMinor - online.dueNowMinor, chargeMinor: online.charge.amountMinor, converted: currency !== "IDR" }
    : null;
}

// ── personal offers ──────────────────────────────────────────────────────────

/** The link of an offer can be rebuilt any time, and only its hash is stored. */
export const offerToken = (offerId: string) => createHmac("sha256", resolveConnectionSecret()).update(`booking-offer:${offerId}`).digest("base64url");
export const offerPath = (slug: string, offerId: string) => `/book/${slug}/offer/${offerToken(offerId)}`;

export type OfferState = "open" | "revoked" | "expired" | "used";

export async function offerState(executor: DbExecutor, offer: BookingOffer): Promise<OfferState> {
  const used = rowsOf<{ n: number }>(
    await executor.execute(sql`select count(*)::int as n from direct_booking_holds where offer_id = ${offer.id}::uuid and status = 'converted'`),
  )[0];
  if ((used?.n ?? 0) > 0) return "used";
  if (offer.revokedAt) return "revoked";
  return offerEndsAt(offer.expiresOn) <= new Date() || offer.checkIn < baliDate() ? "expired" : "open";
}

export async function findOffer(organizationId: string, token: string): Promise<BookingOffer | null> {
  if (!token || token.length > 100) return null;
  const [row] = await requireDb()
    .select()
    .from(bookingOffers)
    .where(and(eq(bookingOffers.organizationId, organizationId), eq(bookingOffers.tokenHash, hashHoldToken(token))))
    .limit(1);
  return row ?? null;
}
