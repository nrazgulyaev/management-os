import "server-only";

import { and, asc, desc, eq, notInArray, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { bookingCoupons, bookingOffers, orgBookingSites } from "@/lib/db/schema/booking-site";
import { projects, villas } from "@/lib/db/schema/projects";
import { bookingPaymentSettings, xenditConnection } from "@/features/direct-booking/stay-payments";
import { baliDate } from "@/features/availability/villa-availability";
import { couponUses, offerPath } from "./services";
import { offerEndsAt } from "./pure";

export async function siteOf(organizationId: string) {
  const [row] = await requireDb().select().from(orgBookingSites).where(eq(orgBookingSites.organizationId, organizationId)).limit(1);
  return row ?? null;
}

export interface VillaChoice {
  id: string;
  name: string;
  /** Currency of its price rules; null = the site cannot quote it. */
  currency: string | null;
  photos: number;
}

export async function villaChoices(organizationId: string): Promise<VillaChoice[]> {
  const db = requireDb();
  const [list, rules] = await Promise.all([
    db
      .select({
        id: villas.id,
        projectId: villas.projectId,
        name: sql<string>`coalesce(${villas.name}, ${villas.unitCode})`,
        photos: sql<number>`(select count(*)::int from villa_photos p where p.villa_id = "villas"."id" and p.url <> '' and p.visible_to_owner)`,
      })
      .from(villas)
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .where(and(eq(projects.organizationId, organizationId), notInArray(villas.status, ["archived", "out_of_service"])))
      .orderBy(asc(villas.name), asc(villas.unitCode)),
    db.execute(sql`select scope_type, villa_id, project_id, currency from pricing_rule_sets where organization_id = ${organizationId}::uuid and status = 'active' order by priority`),
  ]);
  const sets = rowsOf<{ scope_type: string; villa_id: string | null; project_id: string | null; currency: string }>(rules);
  return list.map((v) => ({
    id: v.id,
    name: v.name,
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
  const [site, rows, used] = await Promise.all([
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
    villa,
    path: site ? offerPath(site.slug, offer.id) : null,
    state: booked.has(offer.id) ? "used" : offer.revokedAt ? "revoked" : offerEndsAt(offer.expiresOn) <= now || offer.checkIn < baliDate() ? "expired" : "open",
  }));
}
