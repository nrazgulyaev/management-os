import "server-only";

/**
 * Identical villas are sold on the booking site as one listing: the guest books the
 * pool, the system picks the villa. The count of free villas and the choice of a villa
 * are those of the calendar and the platforms (`features/sales-types`), never our own.
 *
 * A listing's id is the id of the pool's main villa, so every address, coupon and
 * widget that names a villa keeps working when the villa joins a pool.
 */

import type { VillaSalesType } from "@/lib/db/schema/sales-types";
import { activeSalesTypes, loadTypeCalendar, typeMembers } from "@/features/sales-types/calendar";
import { placeStay, sellableNights } from "@/features/sales-types/placement";
import type { DbExecutor } from "@/features/availability/occupancy";

export interface SitePool {
  type: VillaSalesType;
  /** Villas of the pool that can be rented, on whatever dates. */
  villaIds: string[];
}

export async function sitePools(db: DbExecutor, organizationId: string): Promise<SitePool[]> {
  const types = await activeSalesTypes(db, organizationId);
  if (types.length === 0) return [];
  const members = await typeMembers(db, types);
  return types
    .map((type) => ({ type, villaIds: [...new Set(members.filter((m) => m.salesTypeId === type.id).map((m) => m.villaId))] }))
    .filter((p) => p.villaIds.length > 0);
}

export const poolOf = (pools: SitePool[], villaId: string): SitePool | null =>
  pools.find((p) => p.type.leadVillaId === villaId) ?? pools.find((p) => p.villaIds.includes(villaId)) ?? null;

/** The listing a villa is sold as: its pool's main villa, or itself. */
export const listingOf = (pools: SitePool[], villaId: string): string => poolOf(pools, villaId)?.type.leadVillaId ?? villaId;
export const listingsOf = (pools: SitePool[], villaIds: string[]): string[] => [...new Set(villaIds.map((id) => listingOf(pools, id)))];

export interface PoolStay {
  /** Free villas on each night of [from, to). */
  free: Record<string, number>;
  /** One villa of the pool can take the whole stay. */
  fits: boolean;
}

/**
 * The guest asks for exact dates, so a night that the platforms do not get because a
 * longer stay would fit nowhere can still be sold here: `fits` is asked for this stay.
 * A villa closed by hand is never sold.
 */
export async function poolStay(db: DbExecutor, pool: SitePool, from: string, to: string, lockedVillaIds?: string[]): Promise<PoolStay> {
  const { calendar, promised } = await loadTypeCalendar(db, pool.type, { villaIds: lockedVillaIds });
  const nights = sellableNights(calendar, { from, to }, promised);
  const free = Object.fromEntries(nights.map((n) => [n.date, n.units || (n.held ? 1 : 0)]));
  const open = { ...calendar, villas: calendar.villas.map((v) => ({ ...v, closed: [], fixed: [...v.fixed, ...v.closed.map((c) => ({ ...c, stay: false }))] })) };
  return { free, fits: nights.every((n) => free[n.date] > 0) && placeStay(open, { from, to }) !== null };
}

/** Nights the price engine must treat as taken. Without one villa for the whole stay, all of them. */
export const takenNights = (stay: PoolStay, whole: boolean): Record<string, { reason: string }> =>
  Object.fromEntries(Object.entries(stay.free).flatMap(([date, n]) => (n > 0 && (!whole || stay.fits) ? [] : [[date, { reason: "booked" }]])));
