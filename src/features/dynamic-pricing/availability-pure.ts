/**
 * Pure availability merger. No DB / no `server-only` import.
 * Consumes raw shapes from villa_calendar_blocks + bookings + owner
 * stays + maintenance + internal holds and returns a single per-night
 * map of `(date, status, reason)`.
 *
 * Public-facing labels collapse internal categories so guests never
 * see "owner stay" / "maintenance" / "guest in-house" — they always
 * see "Unavailable" or, where applicable, "Min stay" / "Stop sell".
 */
import { enumerateStayNights, parseIsoDate } from "./quote-pure";

export type AvailabilityReason =
  | "available"
  | "guest_booking"
  | "owner_stay"
  | "maintenance_block"
  | "internal_hold"
  | "out_of_order"
  | "channel_hold"
  | "stop_sell"
  | "turnover"
  | "min_los"
  | "unavailable";

export interface NightlyAvailability {
  date: string;
  available: boolean;
  reason: AvailabilityReason;
}

export interface RawBlockInput {
  /** Half-open `[startsAt, endsAt)` interval. */
  startsAt: Date | string;
  endsAt: Date | string;
  blockType: string;
}

export interface RawBookingInput {
  checkIn: string;
  checkOut: string;
  status: string;
}

export interface RawOwnerStayInput {
  requestedStart: string;
  requestedEnd: string;
  status: string;
}

export interface RawStopSellInput {
  startsOn: string;
  endsOn: string;
  channelKey: string | null;
}

/** Pure: collapse internal categories to a guest-safe label. */
export function availabilityLabelForPublic(
  reason: AvailabilityReason,
): { label: string; tone: "success" | "warning" | "danger" | "neutral" } {
  switch (reason) {
    case "available":
      return { label: "Available", tone: "success" };
    case "stop_sell":
      return { label: "Unavailable", tone: "danger" };
    case "min_los":
      return { label: "Minimum stay", tone: "warning" };
    default:
      return { label: "Unavailable", tone: "warning" };
  }
}

/** Pure: full internal label used inside admin surfaces. */
export function availabilityLabelForAdmin(
  reason: AvailabilityReason,
): { label: string; tone: "success" | "warning" | "danger" | "neutral" } {
  switch (reason) {
    case "available":
      return { label: "Available", tone: "success" };
    case "guest_booking":
      return { label: "Guest in-house", tone: "neutral" };
    case "owner_stay":
      return { label: "Owner stay", tone: "neutral" };
    case "maintenance_block":
      return { label: "Maintenance", tone: "warning" };
    case "internal_hold":
      return { label: "Internal hold", tone: "neutral" };
    case "out_of_order":
      return { label: "Out of order", tone: "warning" };
    case "channel_hold":
      return { label: "Channel hold", tone: "neutral" };
    case "stop_sell":
      return { label: "Stop sell", tone: "danger" };
    case "turnover":
      return { label: "Cleaning time", tone: "neutral" };
    case "min_los":
      return { label: "Min stay", tone: "warning" };
    case "unavailable":
      return { label: "Unavailable", tone: "warning" };
  }
}

/**
 * Pure: is this night publicly bookable? Combines the merged nightly
 * availability with explicit channel stop-sell + LOS rules.
 */
export function isPubliclyBookableNight(input: {
  availability: NightlyAvailability;
  channelKey: string;
  stopSells: ReadonlyArray<RawStopSellInput>;
}): boolean {
  if (!input.availability.available) return false;
  for (const r of input.stopSells) {
    if (input.availability.date < r.startsOn) continue;
    if (input.availability.date > r.endsOn) continue;
    if (r.channelKey && r.channelKey !== input.channelKey) continue;
    return false;
  }
  return true;
}

/**
 * Pure: emit the list of blocked-night ISO dates from a per-night
 * availability array. Useful for tests and the admin overlay.
 */
export function detectBlockedNights(
  nightly: ReadonlyArray<NightlyAvailability>,
): string[] {
  return nightly.filter((n) => !n.available).map((n) => n.date);
}
