import "server-only";

import { and, eq, gte, inArray, isNull, lt, notInArray, sql } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema/bookings";
import { pricingCompetitorRates, pricingCompetitors } from "@/lib/db/schema/price-autopilot";
import { loadOccupancyFacts } from "@/features/availability/occupancy";
import { addDaysIso, baliDate, villaNights } from "@/features/availability/villa-availability";
import { listBoardVillas } from "@/features/calendar/board";
import type { BoardVilla } from "@/features/calendar/board-types";
import { channelNights, type ChannelNight } from "@/features/dynamic-pricing/quote-pure";
import type { NightSetting, RuleBundle } from "@/features/dynamic-pricing/rule-types";
import { loadVillaPricing } from "@/features/dynamic-pricing/services";
import { gapsOf, median, type NightFacts } from "./scenario";

/** Everything the scenarios look at, for every villa with a price. */

export const HORIZON_DAYS = 180;
const DAY_MS = 86_400_000;
/** Competitor prices older than this no longer steer ours. */
const TYPED_DAYS = 30;
const READ_DAYS = 5;

const STAYS = ["guest_booking", "internal_hold", "channel_hold", "owner_stay"];

export interface VillaFacts {
  villa: BoardVilla;
  currency: string;
  /** The rules have a lowest price, so an automatic change cannot run away. */
  hasFloor: boolean;
  /** Free nights, today first. */
  free: NightFacts[];
  /** Nights with a price typed by hand. The autopilot keeps away. */
  typed: Set<string>;
  taken: Set<string>;
  /** Direct price of each night with these percents on top of the rules. */
  priceWith: (moves: Map<string, { percent: number; minStay: number | null }>) => Map<string, bigint>;
}

const withoutAuto = (settings: Record<string, NightSetting>): Record<string, NightSetting> =>
  Object.fromEntries(Object.entries(settings).map(([d, s]) => [d, { ...s, auto: undefined }]));

export function directPrices(bundle: RuleBundle, settings: Record<string, NightSetting>, from: string, to: string, today: string): ChannelNight[] {
  return channelNights({ from, to, today, channelKey: "direct", bundle, settings });
}

export async function loadPriceFacts(db: DB, organizationId: string, now = new Date()): Promise<{ today: string; villas: VillaFacts[]; withoutRules: string[] }> {
  const today = baliDate(now);
  const to = addDaysIso(today, HORIZON_DAYS);
  // A stay just past the horizon still closes a gap.
  const far = addDaysIso(to, 15);
  const villas = await listBoardVillas(db, organizationId);
  const ids = villas.map((v) => v.id);
  if (ids.length === 0) return { today, villas: [], withoutRules: [] };
  const [pricing, occupancy, last, market] = await Promise.all([
    loadVillaPricing(villas, organizationId, today, to),
    loadOccupancyFacts(db, ids, today, far),
    db
      .select({ villaId: bookings.villaId, at: sql<string>`max(${bookings.createdAt})` })
      .from(bookings)
      .where(and(eq(bookings.organizationId, organizationId), inArray(bookings.villaId, ids), notInArray(bookings.status, ["cancelled", "no_show", "inquiry"])))
      .groupBy(bookings.villaId),
    loadMarket(db, organizationId, today, to, now),
  ]);
  const lastBooking = new Map(last.map((r) => [r.villaId, new Date(r.at).getTime()]));

  const nightsOf = new Map(villas.map((v) => [v.id, villaNights(occupancy.get(v.id)!, today, far, { now })]));
  /** Booked out of sellable: a night under repair counts for neither. */
  const share = (list: ReadonlyArray<{ reason: string | null }>) => {
    const sellable = list.filter((n) => n.reason === null || n.reason === "turnover" || STAYS.includes(n.reason));
    return sellable.length === 0 ? 0 : Math.round((sellable.filter((n) => n.reason !== null && n.reason !== "turnover").length / sellable.length) * 100);
  };
  const allBooked = Array.from({ length: HORIZON_DAYS }, (_, i) => share([...nightsOf.values()].map((n) => n[i]!)));

  const out: VillaFacts[] = [];
  const withoutRules: string[] = [];
  for (const villa of villas) {
    const { bundle, settings } = pricing.get(villa.id)!;
    if (!bundle) {
      withoutRules.push(villa.name);
      continue;
    }
    const nights = nightsOf.get(villa.id)!;
    const rules = withoutAuto(settings);
    const byRules = directPrices(bundle, rules, today, to, today);
    const gaps = gapsOf(nights.map((n) => ({ date: n.date, free: n.available })));
    const currency = bundle.ruleSet.currency;
    const typed = new Set(Object.entries(settings).flatMap(([d, s]) => (s.priceMinor === null ? [] : [d])));
    const at = lastBooking.get(villa.id);
    const free: NightFacts[] = [];
    const taken = new Set<string>();
    byRules.forEach((price, i) => {
      if (!nights[i]!.available) return void taken.add(price.date);
      if (price.priceMinor === null || typed.has(price.date)) return;
      const gap = gaps.get(price.date);
      free.push({
        date: price.date,
        ahead: i,
        villaBooked: share(nights.slice(Math.max(0, i - 7), i + 8)),
        allBooked: allBooked[i]!,
        gap: gap?.length ?? null,
        firstOfGap: gap?.first ?? false,
        quiet: at === undefined ? null : Math.floor((now.getTime() - at) / DAY_MS),
        ruleMinor: price.priceMinor,
        ruleMinStay: price.minStay,
        marketMinor: median(market.filter((r) => r.date === price.date && r.currency === currency && (r.villaIds === null || r.villaIds.includes(villa.id))).map((r) => r.priceMinor)),
      });
    });
    out.push({
      villa,
      currency,
      hasFloor: bundle.ruleSet.minRateMinor !== null && bundle.ruleSet.minRateMinor > 0n,
      free,
      typed,
      taken,
      priceWith: (moves) => {
        const moved = { ...rules };
        for (const [d, m] of moves) {
          moved[d] = { ...(rules[d] ?? { priceMinor: null, minStay: null, closed: false, closedToArrival: false, closedToDeparture: false }), auto: { ...m, reason: "" } };
        }
        return new Map(directPrices(bundle, moved, today, to, today).map((n) => [n.date, n.priceMinor ?? 0n]));
      },
    });
  }
  return { today, villas: out, withoutRules };
}

export interface MarketRate {
  competitorId: string;
  date: string;
  priceMinor: bigint;
  currency: string;
  villaIds: string[] | null;
}

/** Fresh competitor prices for nights [from, to). */
export async function loadMarket(db: DB, organizationId: string, from: string, to: string, now = new Date()): Promise<MarketRate[]> {
  const typedSince = new Date(now.getTime() - TYPED_DAYS * DAY_MS).toISOString();
  const readSince = new Date(now.getTime() - READ_DAYS * DAY_MS).toISOString();
  return db
    .select({
      competitorId: pricingCompetitorRates.competitorId,
      date: pricingCompetitorRates.stayDate,
      priceMinor: pricingCompetitorRates.priceMinor,
      currency: pricingCompetitorRates.currency,
      villaIds: pricingCompetitors.villaIds,
    })
    .from(pricingCompetitorRates)
    .innerJoin(pricingCompetitors, eq(pricingCompetitors.id, pricingCompetitorRates.competitorId))
    .where(
      and(
        eq(pricingCompetitorRates.organizationId, organizationId),
        isNull(pricingCompetitors.archivedAt),
        gte(pricingCompetitorRates.stayDate, from),
        lt(pricingCompetitorRates.stayDate, to),
        sql`${pricingCompetitorRates.seenAt} > case ${pricingCompetitorRates.source} when 'typed' then ${typedSince}::timestamptz else ${readSince}::timestamptz end`,
      ),
    );
}
