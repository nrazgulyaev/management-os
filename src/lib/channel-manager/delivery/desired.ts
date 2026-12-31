import "server-only";

import { requireDb } from "@/lib/db/client";
import { loadOccupancyFacts, type DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso, baliDate, villaNights } from "@/features/availability/villa-availability";
import { loadChannelNights } from "@/features/dynamic-pricing/services";
import { getSalesType, typeNights, typeVillaIds } from "@/features/sales-types/calendar";
import { enumerateStayNights, type ChannelNight } from "@/features/dynamic-pricing/quote-pure";
import { compressNights } from "./ranges";
import type { AvailabilityRange, NightRange, RateNight, RateRange, SalesChannel } from "./transport";

/**
 * What the platforms should show, worked out from the database at the moment of
 * asking. Used to send, to compare before going live and for the daily check, so
 * all three always mean the same thing.
 */

/** What is offered under one listing: a villa, or a type of identical villas. A stored link is one. */
export interface SalesUnit {
  organizationId: string;
  villaId: string | null;
  salesTypeId: string | null;
}

/** Platforms get this many nights ahead. */
export const HORIZON_NIGHTS = 500;

/**
 * A villa: free = 1, taken = 0. A type: how many of its villas can be sold. Dates closed for sale are not here: they belong to a price
 * and are sent as a stop of that channel's price.
 */
export async function desiredAvailability(
  db: DbExecutor,
  unit: SalesUnit,
  range: NightRange,
): Promise<Array<{ date: string; units: number }>> {
  if (unit.salesTypeId) {
    const type = await getSalesType(db, unit.organizationId, unit.salesTypeId);
    if (!type) throw new Error("Sales type not found");
    // Which nights are held back depends on the nights around them, so the whole
    // window is always worked out, whatever part of it was asked for.
    const today = baliDate();
    const end = addDaysIso(today, HORIZON_NIGHTS);
    const nights = await typeNights(db, type, { from: today, to: range.to > end ? range.to : end });
    return nights.filter((n) => n.date >= range.from && n.date < range.to);
  }
  const villaId = unit.villaId!;
  const facts = (await loadOccupancyFacts(db, [villaId], range.from, range.to)).get(villaId);
  // Never call an unknown villa free.
  if (!facts) throw new Error("Villa not found");
  return villaNights(facts, range.from, range.to, { now: new Date() }).map((n) => ({
    date: n.date,
    units: n.available ? 1 : 0,
  }));
}

/** How many villas the type has at all, on whatever dates. */
export async function typeSize(unit: SalesUnit): Promise<number> {
  const type = await getSalesType(requireDb(), unit.organizationId, unit.salesTypeId!);
  return type ? (await typeVillaIds(requireDb(), type)).length : 0;
}

export function availabilityRanges(nights: Array<{ date: string; units: number }>): AvailabilityRange[] {
  return compressNights(nights, (a, b) => a.units === b.units).map((r) => ({ from: r.from, to: r.to, units: r.value.units }));
}

export type NoPriceReason = "no_rules" | "currency";

export type DesiredRates =
  | { ok: true; byChannel: Map<SalesChannel, ChannelNight[]> }
  | { ok: false; reason: NoPriceReason; byChannel: Map<SalesChannel, ChannelNight[]> };

/**
 * A night without a price of ours is closed, never sold at whatever is there. A type
 * has the prices of its lead villa; nights closed by hand in that villa close only
 * that villa and are already out of the count.
 */
export async function desiredRates(
  input: { unit: SalesUnit; currency: string; channels: SalesChannel[] },
  range: NightRange,
): Promise<DesiredRates> {
  const { organizationId, salesTypeId } = input.unit;
  const type = salesTypeId ? await getSalesType(requireDb(), organizationId, salesTypeId) : null;
  const loaded = await loadChannelNights({
    villaId: type?.leadVillaId ?? input.unit.villaId!,
    organizationId,
    ignoreClosedByHand: type !== null,
    from: range.from,
    to: range.to,
    channelKeys: input.channels,
  });
  if (loaded && loaded.currency === input.currency) {
    const byChannel = new Map<SalesChannel, ChannelNight[]>();
    for (const c of input.channels) {
      byChannel.set(c, loaded.byChannel.get(c)!.map((n) => (n.priceMinor === null ? { ...n, closed: true } : n)));
    }
    return { ok: true, byChannel };
  }
  const closed = enumerateStayNights(range.from, range.to).map((date) => ({ date, priceMinor: null, minStay: 1, closed: true, closedToArrival: false, closedToDeparture: false }));
  return { ok: false, reason: loaded ? "currency" : "no_rules", byChannel: new Map(input.channels.map((c) => [c, closed])) };
}

/** Everything but the price. */
export function sameLimits(a: Omit<RateNight, "priceMinor">, b: Omit<RateNight, "priceMinor">): boolean {
  return a.minStay === b.minStay && a.closed === b.closed && a.closedToArrival === b.closedToArrival && a.closedToDeparture === b.closedToDeparture;
}

export function rateRanges(ratePlanId: string, nights: ChannelNight[]): RateRange[] {
  return compressNights(
    nights,
    (a, b) => a.priceMinor === b.priceMinor && sameLimits(a, b),
  ).map((r) => ({
    from: r.from,
    to: r.to,
    ratePlanId,
    priceMinor: r.value.priceMinor,
    minStay: r.value.minStay,
    closed: r.value.closed,
    closedToArrival: r.value.closedToArrival,
    closedToDeparture: r.value.closedToDeparture,
  }));
}
