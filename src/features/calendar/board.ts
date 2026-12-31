import "server-only";

import { and, eq, inArray, isNull, ne, notInArray } from "drizzle-orm";
import { getDb, type DB } from "@/lib/db/client";
import { villaCalendarBlocks, villaReadinessStates } from "@/lib/db/schema/availability";
import { bookingChannels, bookings, guests } from "@/lib/db/schema/bookings";
import { channelVillaLinks } from "@/lib/db/schema/channel-delivery";
import { channelConnections, channelReservations } from "@/lib/db/schema/channel-manager";
import { channelCalendarEvents, channelCalendarFeeds } from "@/lib/db/schema/integrations";
import { projects, villas } from "@/lib/db/schema/projects";
import { loadOccupancyFacts } from "@/features/availability/occupancy";
import { baliDate, occupiedRanges, villaNights } from "@/features/availability/villa-availability";
import { channelNights } from "@/features/dynamic-pricing/quote-pure";
import { loadVillaPricing } from "@/features/dynamic-pricing/services";
import { readyDot } from "@/features/readiness/lifecycle";
import { listSalesTypes, typeMembers } from "@/features/sales-types/calendar";
import { loadPoolNights } from "@/features/sales-types/pool-nights";
import { FLAG, type BoardData, type BoardNights, type BoardStay, type BoardVilla } from "./board-types";

/**
 * The working calendar, read side. The number of queries does not depend on the
 * number of villas or days. Occupancy comes from `villa-availability` and prices
 * from the pricing engine, so the calendar shows what is really sold.
 */

const NOT_RENTED = ["archived", "out_of_service"];

export async function listBoardVillas(db: DB, organizationId: string): Promise<BoardVilla[]> {
  const [rows, live, types] = await Promise.all([
    db
      .select({
        id: villas.id,
        code: villas.unitCode,
        name: villas.name,
        projectId: villas.projectId,
        project: projects.name,
        bedrooms: villas.bedrooms,
      })
      .from(villas)
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .where(and(eq(projects.organizationId, organizationId), notInArray(villas.status, NOT_RENTED))),
    db
      .select({ villaId: channelVillaLinks.villaId, salesTypeId: channelVillaLinks.salesTypeId, channel: channelConnections.channel })
      .from(channelVillaLinks)
      .innerJoin(channelConnections, eq(channelConnections.unitId, channelVillaLinks.unitId))
      .where(
        and(
          eq(channelVillaLinks.organizationId, organizationId),
          eq(channelVillaLinks.mode, "live"),
          eq(channelConnections.organizationId, organizationId),
          eq(channelConnections.status, "active"),
        ),
      ),
    listSalesTypes(db, organizationId),
  ]);
  const members = await typeMembers(db, types.filter((t) => live.some((l) => l.salesTypeId === t.id)));
  const natural = new Intl.Collator("en", { numeric: true });
  rows.sort((a, b) => natural.compare(a.project, b.project) || natural.compare(a.code, b.code)); // A2 before A10
  return rows.map((v) => ({
    ...v,
    name: v.name ?? v.code,
    currency: null,
    liveOn: [...new Set(live.filter((l) => l.villaId === v.id || members.some((m) => m.villaId === v.id && m.salesTypeId === l.salesTypeId)).map((l) => l.channel as string))],
  }));
}

export async function loadCalendarBoard(input: {
  organizationId: string;
  from: string;
  to: string;
  /** Whose prices to show; "direct" = our own. */
  channelKey?: string;
}): Promise<BoardData> {
  const { organizationId, from, to } = input;
  const channelKey = input.channelKey ?? "direct";
  const today = baliDate();
  const db = getDb();
  if (!db) return { from, to, today, villas: [], nights: {}, reasons: [], stays: [], pools: [] };

  const list = await listBoardVillas(db, organizationId);
  const ids = list.map((v) => v.id);
  const [facts, pricing, states] = await Promise.all([
    loadOccupancyFacts(db, ids, from, to),
    loadVillaPricing(list, organizationId, from, to),
    ids.length === 0
      ? []
      : db
          .select({ villaId: villaReadinessStates.villaId, status: villaReadinessStates.readinessStatus })
          .from(villaReadinessStates)
          .where(and(inArray(villaReadinessStates.villaId, ids), isNull(villaReadinessStates.effectiveTo))),
  ]);

  const state = new Map(states.map((s) => [s.villaId, s.status]));
  for (const v of list) v.ready = readyDot(state.get(v.id));

  const now = new Date();
  const reasons: string[] = [];
  const reasonIndex = new Map<string, number>();
  const indexOf = (text: string) => {
    let i = reasonIndex.get(text);
    if (i === undefined) reasonIndex.set(text, (i = reasons.push(text) - 1));
    return i;
  };
  const noRules = indexOf("No price rules for this villa");

  const nights: Record<string, BoardNights> = {};
  const taken: Array<{ villaId: string; range: ReturnType<typeof occupiedRanges>[number] }> = [];
  for (const v of list) {
    const f = facts.get(v.id)!;
    const { bundle, settings } = pricing.get(v.id)!;
    v.currency = bundle?.ruleSet.currency ?? null;
    for (const range of occupiedRanges(f, { now })) {
      if (range.from < to && range.to > from) taken.push({ villaId: v.id, range });
    }
    const free = villaNights(f, from, to, { now });
    const priced = bundle ? channelNights({ from, to, today, channelKey, bundle, settings, explain: true }) : null;
    const out: BoardNights = { price: [], minStay: [], flags: [], why: [] };
    free.forEach((n, i) => {
      const p = priced?.[i];
      const set = settings[n.date];
      let flags = n.reason === "turnover" ? FLAG.cleaning : 0;
      if (set?.closed) flags |= FLAG.closed;
      if (set?.closedToArrival) flags |= FLAG.noArrival;
      if (set?.closedToDeparture) flags |= FLAG.noDeparture;
      if (set && set.priceMinor !== null) flags |= FLAG.typedPrice;
      if (set && set.minStay !== null) flags |= FLAG.typedMinStay;
      if (p?.closedByRule) flags |= FLAG.closedByRule;
      out.flags.push(flags);
      out.price.push(p?.priceMinor == null ? null : Number(p.priceMinor));
      out.minStay.push(p?.minStay ?? set?.minStay ?? 1);
      out.why.push(p ? indexOf(p.closedByRule ? `${p.reason}. Closed by rule: ${p.closedByRule}` : p.reason!) : noRules);
    });
    nights[v.id] = out;
  }

  const [stays, pools] = await Promise.all([describe(db, organizationId, taken), loadPoolNights(db, organizationId, from, to, facts)]);
  return { from, to, today, villas: list, nights, reasons, stays, pools };
}

const BLOCK_NAMES: Record<string, string> = {
  maintenance_block: "Maintenance",
  deep_cleaning: "Deep cleaning",
  inspection: "Inspection",
  out_of_order: "Out of order",
  internal_hold: "Reserved by the team",
  channel_hold: "Closed by a platform",
  owner_stay: "Owner stay",
};

async function describe(
  db: DB,
  organizationId: string,
  taken: Array<{ villaId: string; range: ReturnType<typeof occupiedRanges>[number] }>,
): Promise<BoardStay[]> {
  const idsOf = (source: string) => [...new Set(taken.filter((t) => t.range.source === source).map((t) => t.range.sourceId!))];
  const bookingIds = idsOf("booking");
  const blockIds = idsOf("block");
  const [bookingRows, platformRows, blockRows] = await Promise.all([
    bookingIds.length === 0
      ? []
      : db
          .select({
            id: bookings.id,
            code: bookings.bookingCode,
            salesTypeId: bookings.salesTypeId,
            pinnedAt: bookings.villaPinnedAt,
            guest: guests.fullName,
            channelKey: bookingChannels.key,
            channelName: bookingChannels.name,
          })
          .from(bookings)
          .leftJoin(guests, eq(guests.id, bookings.guestId))
          .leftJoin(bookingChannels, eq(bookingChannels.id, bookings.channelId))
          .where(and(inArray(bookings.id, bookingIds), eq(bookings.organizationId, organizationId))),
    platformBookings(db, organizationId, bookingIds),
    blockIds.length === 0
      ? []
      : db
          .select({ id: villaCalendarBlocks.id, title: villaCalendarBlocks.title, type: villaCalendarBlocks.blockType, source: villaCalendarBlocks.sourceType })
          .from(villaCalendarBlocks)
          .where(inArray(villaCalendarBlocks.id, blockIds)),
  ]);
  const booking = new Map(bookingRows.map((b) => [b.id, b]));
  const soldAs = await boardTypes(db, organizationId, bookingRows.flatMap((b) => b.salesTypeId ?? []));
  const block = new Map(blockRows.map((b) => [b.id, b]));

  return taken.map(({ villaId, range }): BoardStay => {
    const base = { id: range.sourceId!, villaId, from: range.from, to: range.to, channelKey: null, channelName: null };
    switch (range.source) {
      case "booking": {
        const b = booking.get(range.sourceId!);
        const status = range.bookingStatus!;
        const platform = platformRows.get(range.sourceId!) ?? null;
        const lock = moveLock(status, platform, b?.salesTypeId ?? null);
        const type = soldAs.get(b?.salesTypeId ?? "");
        return {
          ...base,
          kind: "booking",
          status,
          label: b?.guest ?? b?.code ?? "Booking",
          code: b?.code,
          channelKey: b?.channelKey ?? null,
          channelName: b?.channelName ?? null,
          ...(type ? { type: { ...type, pinned: b!.pinnedAt !== null } } : {}),
          ...(lock ? { locked: lock } : status === "checked_in" ? { onlyCheckout: true } : platform ? { onlyVilla: true } : {}),
        };
      }
      case "block": {
        const b = block.get(range.sourceId!);
        const name = BLOCK_NAMES[b?.type ?? ""] ?? "Closed";
        const own = b?.source === "manual";
        return { ...base, kind: "block", status: b?.type ?? "unavailable", label: own ? b!.title : name, removable: own };
      }
      case "hold":
        return { ...base, kind: "hold", status: "hold", label: "Hold for a direct booking" };
      case "owner_stay":
        return { ...base, kind: "owner_stay", status: "owner_stay", label: "Owner stay" };
      default:
        return { ...base, kind: "conflict", status: "conflict", label: "Double booking: decide" };
    }
  });
}

const PLATFORM_NAMES: Record<string, string> = {
  airbnb: "Airbnb",
  booking_com: "Booking.com",
  agoda: "Agoda",
  expedia: "Expedia",
  trip_com: "Trip.com",
  vrbo: "Vrbo",
  hotels_com: "Hotels.com",
};

/** Bookings that came from a platform and still belong to it: booking id → platform name. */
export async function platformBookings(
  db: Pick<DB, "select">,
  organizationId: string,
  bookingIds: string[],
): Promise<Map<string, string>> {
  if (bookingIds.length === 0) return new Map();
  // Calendar links (iCal) make bookings too, without a reservation row.
  const linked = await db
    .select({ bookingId: channelCalendarEvents.bookingId, channel: bookingChannels.name, feed: channelCalendarFeeds.feedName })
    .from(channelCalendarEvents)
    .innerJoin(bookings, eq(bookings.id, channelCalendarEvents.bookingId))
    .innerJoin(channelCalendarFeeds, eq(channelCalendarFeeds.id, channelCalendarEvents.feedId))
    .leftJoin(bookingChannels, eq(bookingChannels.id, channelCalendarFeeds.bookingChannelId))
    .where(
      and(
        inArray(channelCalendarEvents.bookingId, bookingIds),
        eq(channelCalendarEvents.status, "active"),
        eq(bookings.organizationId, organizationId),
      ),
    );
  const rows = await db
    .select({ bookingId: channelReservations.internalBookingId, channel: channelConnections.channel })
    .from(channelReservations)
    .innerJoin(channelConnections, eq(channelConnections.id, channelReservations.channelConnectionId))
    .where(
      and(
        eq(channelReservations.organizationId, organizationId),
        inArray(channelReservations.internalBookingId, bookingIds),
        ne(channelConnections.channel, "direct"),
      ),
    );
  return new Map([
    ...linked.map((r) => [r.bookingId!, r.channel ?? r.feed] as const),
    ...rows.map((r) => [r.bookingId!, PLATFORM_NAMES[r.channel] ?? r.channel] as const),
  ]);
}

async function boardTypes(db: DB, organizationId: string, ids: string[]): Promise<Map<string, { name: string; villaIds: string[] }>> {
  if (ids.length === 0) return new Map();
  const types = (await listSalesTypes(db, organizationId)).filter((t) => ids.includes(t.id));
  const members = await typeMembers(db, types);
  return new Map(types.map((t) => [t.id, { name: t.name, villaIds: [...new Set(members.filter((m) => m.salesTypeId === t.id).map((m) => m.villaId))] }]));
}

/** Why a booking cannot be changed here at all, or null. A platform booking of a type may still change its villa. */
export function moveLock(status: string, platform: string | null, salesTypeId: string | null): string | null {
  if (status === "checked_out") return "The guest has already left, so the dates are final.";
  if (status === "cancelled" || status === "no_show") return "This booking is cancelled.";
  if (platform && (!salesTypeId || status === "checked_in")) {
    return `This is a ${platform} booking. ${platform} does not let other systems change its dates. Change it in ${platform}, and the calendar follows. For extra nights paid to you directly, add a separate booking.`;
  }
  return null;
}
