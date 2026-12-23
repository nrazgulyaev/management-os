/**
 * The one answer to "is this villa free on these nights". Pure: no database, no
 * clock of its own. Every screen, booking path and channel push goes through
 * here (via `occupancy.ts`), so they cannot disagree.
 *
 * A night is the calendar date the guest goes to sleep on. Stays are half-open
 * [checkIn, checkOut): the check-out day is free for the next guest.
 */

export type OccupancyReason =
  | "guest_booking"
  | "owner_stay"
  | "maintenance_block"
  | "out_of_order"
  | "internal_hold"
  | "channel_hold"
  | "stop_sell"
  | "turnover"
  | "unavailable";

export interface OccupancyFacts {
  bookings: ReadonlyArray<{ id: string; checkIn: string; checkOut: string; status: string }>;
  holds: ReadonlyArray<{
    id: string;
    checkIn: string;
    checkOut: string;
    status: string;
    expiresAt: Date | string;
  }>;
  blocks: ReadonlyArray<{
    id: string;
    blockType: string;
    status: string;
    startsAt: Date | string;
    endsAt: Date | string;
    sourceType?: string | null;
    sourceId?: string | null;
  }>;
  ownerStays: ReadonlyArray<{
    id: string;
    requestedStart: string;
    requestedEnd: string;
    status: string;
  }>;
  /** Channel bookings that collide with something and wait for a person. */
  channelConflicts?: ReadonlyArray<{ id: string; checkIn: string; checkOut: string }>;
  /** Dates closed for sale; both ends included. `channelKey` null = every channel. */
  closedDates: ReadonlyArray<{ startsOn: string; endsOn: string; channelKey: string | null }>;
  turnover: { checkoutTime: string; checkinTime: string; minTurnoverMinutes: number };
}

export interface OccupancyOptions {
  now: Date;
  /**
   * Count the dates closed for sale on this channel. Leave out when a person
   * books by hand: closed for sale is not the same as occupied.
   */
  saleChannel?: string;
  /** The record being changed must not conflict with itself. */
  exclude?: {
    bookingId?: string;
    holdId?: string;
    ownerStayId?: string;
    blockSourceId?: string;
    channelReservationId?: string;
  };
}

export interface OccupiedRange {
  /** Nights [from, to). */
  from: string;
  to: string;
  reason: OccupancyReason;
  source: "booking" | "hold" | "owner_stay" | "block" | "channel_conflict" | "closed_dates";
  sourceId: string | null;
  /** Status of the booking behind the range. */
  bookingStatus?: string;
}

export interface VillaNight {
  date: string;
  available: boolean;
  reason: OccupancyReason | null;
}

const DAY_MS = 86_400_000;
const BALI_OFFSET_MS = 8 * 3_600_000;

const toDay = (iso: string): number => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
const fromDay = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** Today's calendar date in Bali (Asia/Makassar, UTC+8, no daylight saving). */
export function baliDate(now: Date = new Date()): string {
  return new Date(now.getTime() + BALI_OFFSET_MS).toISOString().slice(0, 10);
}

/** ISO date `days` after `iso`. */
export function addDaysIso(iso: string, days: number): string {
  return fromDay(toDay(iso) + days);
}

/**
 * Nights a villa must stay empty between two stays. 0 when cleaning fits between
 * check-out and check-in on the same day, which is the usual policy.
 */
export function turnoverBufferNights(t: OccupancyFacts["turnover"]): number {
  const minutes = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + (m || 0);
  };
  const missing = t.minTurnoverMinutes - (minutes(t.checkinTime) - minutes(t.checkoutTime));
  return missing <= 0 ? 0 : Math.ceil(missing / 1440);
}

export function blockReason(blockType: string): OccupancyReason {
  switch (blockType) {
    case "guest_booking":
    case "owner_stay":
    case "out_of_order":
    case "internal_hold":
    case "channel_hold":
      return blockType;
    case "maintenance_block":
    case "deep_cleaning":
    case "inspection":
      return "maintenance_block";
    default:
      return "unavailable";
  }
}

/**
 * Nights covered by a calendar block. Date blocks are stored midnight to midnight
 * UTC and mean exactly those dates. A block with a time of day takes every Bali
 * date it touches.
 */
export function blockNights(startsAt: Date | string, endsAt: Date | string): [string, string] {
  const s = new Date(startsAt).getTime();
  const e = new Date(endsAt).getTime();
  if (s % DAY_MS === 0 && e % DAY_MS === 0) return [fromDay(s / DAY_MS), fromDay(e / DAY_MS)];
  return [
    fromDay(Math.floor((s + BALI_OFFSET_MS) / DAY_MS)),
    fromDay(Math.floor((e - 1 + BALI_OFFSET_MS) / DAY_MS) + 1),
  ];
}

/** Everything that takes nights, in the order a reason is reported. */
export function occupiedRanges(facts: OccupancyFacts, opts: OccupancyOptions): OccupiedRange[] {
  const ex = opts.exclude ?? {};
  const out: OccupiedRange[] = [];
  const add = (r: OccupiedRange) => {
    if (r.from < r.to) out.push(r);
  };

  for (const b of facts.bookings) {
    if (b.status === "cancelled" || b.status === "no_show" || b.id === ex.bookingId) continue;
    add({ from: b.checkIn, to: b.checkOut, reason: "guest_booking", source: "booking", sourceId: b.id, bookingStatus: b.status });
  }
  for (const s of facts.ownerStays) {
    if ((s.status !== "approved" && s.status !== "completed") || s.id === ex.ownerStayId) continue;
    add({ from: s.requestedStart, to: s.requestedEnd, reason: "owner_stay", source: "owner_stay", sourceId: s.id });
  }
  for (const b of facts.blocks) {
    if (b.status !== "active") continue;
    // Copies of a booking or a hold. The booking and the hold themselves decide,
    // so a stale copy can neither block nor free anything.
    if (b.sourceType === "booking" || b.sourceType === "direct_booking_hold") continue;
    if (b.sourceId && (b.sourceId === ex.ownerStayId || b.sourceId === ex.blockSourceId)) continue;
    const [from, to] = blockNights(b.startsAt, b.endsAt);
    add({ from, to, reason: blockReason(b.blockType), source: "block", sourceId: b.id });
  }
  for (const h of facts.holds) {
    if (h.status !== "active" || h.id === ex.holdId) continue;
    if (new Date(h.expiresAt).getTime() <= opts.now.getTime()) continue;
    add({ from: h.checkIn, to: h.checkOut, reason: "internal_hold", source: "hold", sourceId: h.id });
  }
  // The channel has promised these nights to a guest. Until a person decides, they
  // must not be sold a third time.
  for (const c of facts.channelConflicts ?? []) {
    if (c.id === ex.channelReservationId) continue;
    add({ from: c.checkIn, to: c.checkOut, reason: "channel_hold", source: "channel_conflict", sourceId: c.id });
  }
  if (opts.saleChannel !== undefined) {
    for (const c of facts.closedDates) {
      if (c.channelKey && c.channelKey !== opts.saleChannel) continue;
      add({ from: c.startsOn, to: addDaysIso(c.endsOn, 1), reason: "stop_sell", source: "closed_dates", sourceId: null });
    }
  }
  return out;
}

/** People sleep in the villa, so it needs cleaning before the next arrival. */
const isStay = (r: OccupiedRange) => r.source !== "block" && r.source !== "closed_dates";

/**
 * What stands in the way of a new stay on [from, to). Empty = free. A range whose
 * own nights are clear but whose cleaning does not fit comes back as "turnover".
 */
export function findOccupancyConflicts(
  facts: OccupancyFacts,
  from: string,
  to: string,
  opts: OccupancyOptions,
): OccupiedRange[] {
  const buffer = turnoverBufferNights(facts.turnover);
  const out: OccupiedRange[] = [];
  for (const r of occupiedRanges(facts, opts)) {
    if (from < r.to && r.from < to) out.push(r);
    else if (
      buffer > 0 &&
      isStay(r) &&
      from < addDaysIso(r.to, buffer) &&
      addDaysIso(r.from, -buffer) < to
    ) {
      out.push({ ...r, reason: "turnover" });
    }
  }
  return out;
}

/** Night by night over [from, to). */
export function villaNights(
  facts: OccupancyFacts,
  from: string,
  to: string,
  opts: OccupancyOptions,
): VillaNight[] {
  const start = toDay(from);
  const length = Math.max(0, toDay(to) - start);
  const reasons = new Array<OccupancyReason | null>(length).fill(null);
  const mark = (a: number, b: number, reason: OccupancyReason) => {
    for (let i = Math.max(0, a - start); i < Math.min(length, b - start); i++) reasons[i] ??= reason;
  };
  const ranges = occupiedRanges(facts, opts);
  for (const r of ranges) mark(toDay(r.from), toDay(r.to), r.reason);
  const buffer = turnoverBufferNights(facts.turnover);
  if (buffer > 0) {
    for (const r of ranges.filter(isStay)) {
      mark(toDay(r.from) - buffer, toDay(r.from), "turnover");
      mark(toDay(r.to), toDay(r.to) + buffer, "turnover");
    }
  }
  return reasons.map((reason, i) => ({ date: fromDay(start + i), available: reason === null, reason }));
}
