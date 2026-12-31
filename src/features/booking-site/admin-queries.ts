import "server-only";

import { asc, desc, eq, notInArray, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { bookingCoupons, bookingOffers, orgBookingSites } from "@/lib/db/schema/booking-site";
import { projects, villas } from "@/lib/db/schema/projects";
import { bookingPaymentSettings, xenditConnection } from "@/features/direct-booking/stay-payments";
import { baliDate } from "@/features/availability/villa-availability";
import { listingOf, listingsOf, poolOf, sitePools } from "./pools";
import { couponUses, offerPath } from "./services";
import { offerEndsAt } from "./pure";

export async function siteOf(organizationId: string) {
  const [row] = await requireDb().select().from(orgBookingSites).where(eq(orgBookingSites.organizationId, organizationId)).limit(1);
  // Villas of one pool are one choice, see `villaChoices`.
  return row ? { ...row, villaIds: listingsOf(await sitePools(requireDb(), organizationId), row.villaIds) } : null;
}

/** What can be put on the site: a villa, or a pool of identical villas under its main villa's id. */
export interface VillaChoice {
  id: string;
  /** Villas in the pool; 1 = one villa. */
  sameVillas: number;
  name: string;
  /** Currency of its price rules; null = the site cannot quote it. */
  currency: string | null;
  photos: number;
}

export async function villaChoices(organizationId: string): Promise<VillaChoice[]> {
  const db = requireDb();
  const [pools, all, rules] = await Promise.all([
    sitePools(db, organizationId),
    db
      .select({
        id: villas.id,
        projectId: villas.projectId,
        rentable: sql<boolean>`${notInArray(villas.status, ["archived", "out_of_service"])}`,
        name: sql<string>`coalesce(${villas.name}, ${villas.unitCode})`,
        photos: sql<number>`(select count(*)::int from villa_photos p where p.villa_id = "villas"."id" and p.url <> '' and p.visible_to_owner)`,
      })
      .from(villas)
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .where(eq(projects.organizationId, organizationId))
      .orderBy(asc(villas.name), asc(villas.unitCode)),
    db.execute(sql`select scope_type, villa_id, project_id, currency from pricing_rule_sets where organization_id = ${organizationId}::uuid and status = 'active' order by priority`),
  ]);
  const sets = rowsOf<{ scope_type: string; villa_id: string | null; project_id: string | null; currency: string }>(rules);
  // The main villa stands for its pool, even while it is itself out of service.
  const list = all.filter((v) => (v.rentable ? listingOf(pools, v.id) === v.id : pools.some((p) => p.type.leadVillaId === v.id)));
  return list.map((v) => ({
    id: v.id,
    sameVillas: poolOf(pools, v.id)?.villaIds.length ?? 1,
    name: poolOf(pools, v.id)?.type.name ?? v.name,
    photos: v.photos,
    currency:
      (sets.find((s) => s.scope_type === "villa" && s.villa_id === v.id) ??
        sets.find((s) => s.scope_type === "project" && s.project_id === v.projectId) ??
        sets.find((s) => s.scope_type === "global"))?.currency ?? null,
  }));
}

export async function paymentRules(organizationId: string) {
  const [settings, connection] = await Promise.all([bookingPaymentSettings(organizationId), xenditConnection(organizationId)]);
  return {
    chargeMode: settings.chargeMode,
    depositPercent: settings.depositPercent,
    paymentWindowMinutes: settings.paymentWindowMinutes,
    usdToIdr: settings.usdToIdr,
    account: connection ? { name: connection.accountName ?? "Xendit", mode: connection.mode } : null,
  };
}

export async function listCoupons(organizationId: string) {
  const db = requireDb();
  const rows = await db.select().from(bookingCoupons).where(eq(bookingCoupons.organizationId, organizationId)).orderBy(desc(bookingCoupons.createdAt)).limit(200);
  const uses = await couponUses(db, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, uses: uses.get(r.id) ?? 0 }));
}

export async function listOffers(organizationId: string) {
  const db = requireDb();
  const [pools, site, rows, used] = await Promise.all([
    sitePools(db, organizationId),
    siteOf(organizationId),
    db
      .select({ offer: bookingOffers, villa: sql<string>`coalesce(${villas.name}, ${villas.unitCode})` })
      .from(bookingOffers)
      .innerJoin(villas, eq(villas.id, bookingOffers.villaId))
      .where(eq(bookingOffers.organizationId, organizationId))
      .orderBy(desc(bookingOffers.createdAt))
      .limit(100),
    db.execute(sql`select distinct offer_id as id from direct_booking_holds where organization_id = ${organizationId}::uuid and offer_id is not null and status = 'converted'`),
  ]);
  const booked = new Set(rowsOf<{ id: string }>(used).map((r) => r.id));
  const now = new Date();
  return rows.map(({ offer, villa }) => ({
    ...offer,
    villa: poolOf(pools, offer.villaId)?.type.name ?? villa,
    path: site ? offerPath(site.slug, offer.id) : null,
    state: booked.has(offer.id) ? "used" : offer.revokedAt ? "revoked" : offerEndsAt(offer.expiresOn) <= now || offer.checkIn < baliDate() ? "expired" : "open",
  }));
}
