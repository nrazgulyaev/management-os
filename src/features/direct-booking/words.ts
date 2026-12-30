/** States of direct bookings in plain words, for the team's pages. No database. */
import { formatMinor } from "./detail-pure";

type Tone = "ok" | "warn" | "danger" | "quiet";
export type Said = { label: string; tone: Tone };

/** Unknown states keep their own name instead of breaking the page. */
const said = (map: Record<string, Said>) => (key: string): Said => map[key] ?? { label: key.replace(/_/g, " "), tone: "quiet" };

export const holdSaid = said({
  active: { label: "Held now", tone: "warn" },
  converted: { label: "Booked", tone: "ok" },
  expired: { label: "Time ran out", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
  rejected: { label: "Declined", tone: "quiet" },
});

export const requestSaid = said({
  submitted: { label: "New", tone: "danger" },
  under_review: { label: "Being looked at", tone: "warn" },
  approved: { label: "Approved", tone: "ok" },
  converted: { label: "Booked", tone: "ok" },
  rejected: { label: "Declined", tone: "quiet" },
  expired: { label: "Time ran out", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
});

export const incomeSaid = said({
  pending: { label: "Waiting", tone: "warn" },
  posted: { label: "In the statement", tone: "ok" },
  skipped_no_booking: { label: "No booking yet", tone: "quiet" },
  skipped_locked_period: { label: "Month is closed", tone: "warn" },
  failed: { label: "Did not work", tone: "danger" },
  reversed: { label: "Taken back", tone: "quiet" },
});

export const stageSaid = said({
  quote_held: { label: "Dates held", tone: "warn" },
  request_submitted: { label: "Request sent", tone: "warn" },
  under_review: { label: "Team is looking", tone: "warn" },
  deposit_required: { label: "Payment needed", tone: "danger" },
  deposit_pending_confirmation: { label: "Payment being checked", tone: "warn" },
  deposit_confirmed: { label: "Payment received", tone: "ok" },
  approved: { label: "Approved", tone: "ok" },
  confirmed: { label: "Confirmed", tone: "ok" },
  in_house: { label: "Staying now", tone: "ok" },
  completed: { label: "Stay is over", tone: "quiet" },
  expired: { label: "Time ran out", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
  rejected: { label: "Declined", tone: "quiet" },
  failed: { label: "Something failed", tone: "danger" },
});

const EVENTS: Record<string, string> = {
  request_submitted: "Request sent",
  under_review: "Taken to look at",
  approved: "Approved",
  rejected: "Declined",
  cancelled: "Cancelled",
  guest_cancelled: "The guest cancelled",
  hold_expired: "The held dates were released",
  converted_to_booking: "Became a booking",
  created: "Payment opened",
  session_created: "Payment page made",
  provider_failed: "Payment did not go through",
  manually_marked_paid: "Marked paid by the team",
  guest_claimed_paid: "The guest says it is paid",
  paid: "Paid",
  expired: "Not paid in time",
  refunded: "Money returned",
  confirmation_mailed: "Confirmation sent by email",
  confirmation_not_mailed: "Confirmation email did not go out",
};
export const eventSaid = (key: string) => EVENTS[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, " ");

const ACTORS: Record<string, string> = { guest: "Guest", internal: "Team", system: "Automatic", provider: "Payment provider" };
export const actorSaid = (key: string) => ACTORS[key] ?? key;

/** "USD 1,240" and "USD 1,240.50": whole sums without the empty cents. */
export const sum = (minor: bigint, currency: string | null) => formatMinor(minor, currency).replace(/\.00$/, "");

export const nightsSaid = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;
export const guestsSaid = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

/** The four tones of the payment labels, as the dots of the working pages know them. */
export const dot = (tone: string): Tone => (tone === "ok" || tone === "warn" || tone === "danger" ? tone : tone === "info" ? "warn" : "quiet");
