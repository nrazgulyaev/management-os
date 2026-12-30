import type { Said } from "@/features/operations/ops-words";
import { humanize } from "@/lib/display";
import { formatMoneyMinor } from "@/lib/money";

/** How the service menu and its orders read on screen: plain words instead of codes. */

const said =
  (map: Record<string, Said>) =>
  (code: string): Said =>
    map[code] ?? { label: String(humanize(code)), tone: "quiet" };

export const orderSaid = said({
  requested: { label: "New", tone: "danger" },
  reviewing: { label: "Checking", tone: "warn" },
  confirmed: { label: "Confirmed", tone: "ok" },
  scheduled: { label: "Planned", tone: "ok" },
  fulfilled: { label: "Done", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
  rejected: { label: "Declined", tone: "quiet" },
});

/** Where the money of a finished order is. */
export const incomeSaid = said({
  pending: { label: "Not in income", tone: "warn" },
  failed: { label: "Not in income", tone: "danger" },
  bridged: { label: "In income", tone: "ok" },
  skipped_no_charge: { label: "Free", tone: "quiet" },
  skipped_locked_period: { label: "Month closed", tone: "warn" },
  reversed: { label: "Taken back", tone: "quiet" },
});

export const menuSaid = said({
  active: { label: "On the menu", tone: "ok" },
  paused: { label: "Paused", tone: "warn" },
  archived: { label: "Removed", tone: "quiet" },
});

const EVENTS: Record<string, string> = {
  created: "Ordered",
  reviewing: "Taken for a check",
  confirmed: "Confirmed",
  scheduled: "Planned",
  fulfilled: "Done",
  cancelled: "Cancelled",
  rejected: "Declined",
  note_added: "Note",
  finance_bridged: "Added to income",
};
export const eventSaid = (code: string) => EVENTS[code] ?? String(humanize(code));

export const SERVICE_KINDS: Record<string, string> = {
  transfer: "Transfer",
  chef: "Private chef",
  breakfast: "Breakfast",
  massage: "Massage",
  vehicle: "Car or scooter",
  equipment: "Things to rent",
  experience: "Trip or class",
  housekeeping: "Extra cleaning",
  laundry: "Laundry",
  late_checkout: "Late check-out",
  early_checkin: "Early check-in",
  other: "Other",
};
export const kindSaid = (code: string | null) => (code ? SERVICE_KINDS[code] ?? String(humanize(code)) : "Service");

export const PRICE_WAYS: Record<string, string> = {
  fixed: "One price",
  per_person: "For each person",
  per_day: "For each day",
  per_hour: "For each hour",
  per_item: "For each piece",
  quote_required: "We name the price",
  free: "Free",
};

const UNITS: Record<string, string> = { per_person: "a person", per_day: "a day", per_hour: "an hour", per_item: "a piece" };

/** The price as the menu shows it: the sum, and what it is for. */
export function menuPrice(s: { pricingModel: string; basePriceMinor: bigint; currency: string }): { sum: string; unit: string | null } {
  if (s.pricingModel === "free") return { sum: "Free", unit: null };
  if (s.pricingModel === "quote_required") return { sum: "On request", unit: null };
  return { sum: formatMoneyMinor(s.basePriceMinor, s.currency), unit: UNITS[s.pricingModel] ?? null };
}

export const orderSum = (o: { guestPriceMinor: bigint; currency: string }) => (o.guestPriceMinor === 0n ? "No price" : formatMoneyMinor(o.guestPriceMinor, o.currency));

/** Sums in different currencies are never added together. */
export const sumsSaid = (sums: { currency: string; minor: bigint }[]) => (sums.length === 0 ? "None yet" : sums.map((s) => formatMoneyMinor(s.minor, s.currency)).join(" + "));

export const OPEN_ORDERS = ["requested", "reviewing", "confirmed", "scheduled"];
export const ASKING = ["requested", "reviewing"];
