import "server-only";

/** A stay chosen on the site becomes a hold, at the price the guest was shown. */

import { and, eq, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { bookingCoupons, bookingOffers } from "@/lib/db/schema/booking-site";
import { directBookingHolds } from "@/lib/db/schema/direct-booking";
import { recordAuditEvent } from "@/features/audit/services";
import { baliDate } from "@/features/availability/villa-availability";
import { releaseInternalHoldBlockForDirectHold } from "@/features/direct-booking/availability";
import { handleCreateHold, type SiteHoldRules } from "@/features/direct-booking/public-api";
import { checkAndRecordRateLimit, updateHoldStatus } from "@/features/direct-booking/services";
import { hashPublicIp } from "@/features/direct-booking/token";
import { offerEndsAt, stayProblem, stayTerms, type CouponProblem } from "./pure";
import { applyCoupon, findCoupon, findOffer, fits, loadVillas, offerState, SITE_CHANNEL, type PublicSite } from "./services";

export type BookProblem = "unavailable" | "rate_limited" | "offer_over" | "offer_busy" | "failed" | `coupon_${CouponProblem}`;
export type BookResult = { ok: true; token: string } | { ok: false; problem: BookProblem };

const no = (problem: BookProblem): BookResult => ({ ok: false, problem });

async function create(input: { villaId: string; checkIn: string; checkOut: string; guests: number }, who: { ip: string | null; userAgent: string | null }, site: SiteHoldRules): Promise<BookResult> {
  const out = await handleCreateHold({
    input: { villaId: input.villaId, checkIn: input.checkIn, checkOut: input.checkOut, guestCount: input.guests, channelKey: SITE_CHANNEL },
    ip: who.ip,
    userAgent: who.userAgent,
    site,
  });
  if (out.ok) return { ok: true, token: String(out.body.holdToken) };
  if (out.status === 429) return no("rate_limited");
  const reason = String(out.body.reason);
  if (reason.startsWith("coupon_") || reason === "offer_over" || reason === "offer_busy") return no(reason as BookProblem);
  return no(out.status === 409 ? "unavailable" : "failed");
}

export async function createSiteHold(
  site: PublicSite,
  input: { villaId: string; checkIn: string; checkOut: string; guests: number; coupon?: string | null },
  who: { ip: string | null; userAgent: string | null },
): Promise<BookResult> {
  // `villaIds` of a public site are listings, so a pool is asked for by its main villa.
  if (site.preview || !site.villaIds.includes(input.villaId) || !Number.isInteger(input.guests) || input.guests < 1) return no("failed");
  if (stayProblem(input.checkIn, input.checkOut, baliDate())) return no("unavailable");
  const [villa] = await loadVillas(site.organizationId, [input.villaId]);
  if (!villa || !fits(villa, input.guests)) return no("unavailable");

  const code = input.coupon?.trim();
  let coupon: Awaited<ReturnType<typeof findCoupon>> = null;
  if (code) {
    if (!(await couponAttemptAllowed(who.ip))) return no("rate_limited");
    coupon = await findCoupon(site.organizationId, code);
    if (!coupon) return no("coupon_unknown");
  }
  const terms = stayTerms({ ...villa, balanceDueDays: site.balanceDueDays }, input.checkIn, baliDate());
  return create(input, who, {
    organizationId: site.organizationId,
    price: async (tx, listMinor, currency) => {
      if (!coupon) return { totalMinor: listMinor, snapshot: { terms } };
      // One company code, many villas: the count and the insert happen one at a time.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"booking-coupon:" + coupon.id}, 0))`);
      const [fresh] = rowsOf<{ active: boolean; max_uses: number | null }>(
        await tx.execute(sql`select active, max_uses from ${bookingCoupons} where id = ${coupon.id}::uuid`),
      );
      const d = await applyCoupon(tx, fresh ? { ...coupon, active: fresh.active, maxUses: fresh.max_uses } : null, {
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        villaId: input.villaId,
        currency,
        totalMinor: listMinor,
      });
      if ("problem" in d) return { refuse: `coupon_${d.problem}` };
      return { totalMinor: listMinor - d.discountMinor, couponId: coupon.id, snapshot: { terms, discountMinor: d.discountMinor.toString(), couponCode: coupon.code } };
    },
  });
}

/** Ten codes in ten minutes is plenty for a guest and useless for guessing. */
export async function couponAttemptAllowed(ip: string | null): Promise<boolean> {
  const r = await checkAndRecordRateLimit({ ipHash: `c:${hashPublicIp(ip) ?? "anonymous"}`, maxHolds: 10, windowMinutes: 10, blockMinutes: 10 });
  return r.allowed;
}

export async function createOfferHold(
  site: PublicSite,
  input: { token: string; guests: number },
  who: { ip: string | null; userAgent: string | null },
): Promise<BookResult> {
  if (site.preview || !Number.isInteger(input.guests) || input.guests < 1) return no("failed");
  const db = requireDb();
  const offer = await findOffer(site.organizationId, input.token);
  if (!offer || (await offerState(db, offer)) !== "open") return no("offer_over");
  const [villa] = await loadVillas(site.organizationId, [offer.villaId]);
  if (!villa || !fits(villa, input.guests)) return no("unavailable");

  // The guest came back to the link before sending details: their first hold is let go.
  const abandoned = rowsOf<{ id: string }>(
    await db.execute(sql`
      select h.id from direct_booking_holds h
      where h.offer_id = ${offer.id}::uuid and h.status = 'active' and h.expires_at > now()
        and not exists (select 1 from direct_booking_requests r where r.hold_id = h.id)`),
  );
  for (const h of abandoned) {
    await updateHoldStatus(h.id, "cancelled");
    await releaseInternalHoldBlockForDirectHold(h.id);
  }
  const liveHold = and(eq(directBookingHolds.offerId, offer.id), eq(directBookingHolds.status, "active"), sql`${directBookingHolds.expiresAt} > now()`);
  const [busy] = await db.select({ id: directBookingHolds.id }).from(directBookingHolds).where(liveHold);
  if (busy) return no("offer_busy");

  const terms = stayTerms({ ...villa, balanceDueDays: site.balanceDueDays }, offer.checkIn, baliDate());
  const out = await create({ villaId: offer.villaId, checkIn: offer.checkIn, checkOut: offer.checkOut, guests: input.guests }, who, {
    organizationId: site.organizationId,
    ignoreStayLimits: true,
    price: async (tx, listMinor, currency) => {
      const [o] = await tx.select().from(bookingOffers).where(and(eq(bookingOffers.id, offer.id), eq(bookingOffers.organizationId, site.organizationId)));
      if (!o || (await offerState(tx, o)) !== "open" || o.currency !== currency) return { refuse: "offer_over" };
      const ends = offerEndsAt(o.expiresOn);
      const usual = new Date(Date.now() + 15 * 60_000);
      return { totalMinor: o.priceMinor, offerId: o.id, expiresAt: ends < usual ? ends : usual, snapshot: { terms, offer: true, listMinor: listMinor.toString() } };
    },
  });
  if (out.ok) await recordAuditEvent({ organizationId: site.organizationId, actorUserId: null, action: "booking_site.offer.held", entityType: "booking_offer", entityId: offer.id });
  return out;
}
