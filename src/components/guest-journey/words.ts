import type { Tone } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";

/** The guest's stay in plain words. Keys are the ones the server knows, see features/guest-journey/schema.ts. */

export const STAGES: Record<string, string> = {
  pre_arrival: "Before arrival",
  arrival_day: "The day of arrival",
  in_stay: "During the stay",
  pre_checkout: "Before leaving",
  checkout_day: "The day of leaving",
  post_stay: "After the stay",
};

export const ANCHORS: Record<string, string> = {
  check_in: "check-in",
  check_out: "check-out",
  booking_created: "the booking is made",
  stay_token_issued: "the guest gets the stay page",
  guest_arrived: "the guest arrives",
  guest_checked_out: "the guest leaves",
};

/** What a guest can be offered. */
export const OFFERS: Record<string, string> = {
  airport_transfer: "Airport pickup",
  breakfast: "Breakfast",
  private_chef: "Private chef",
  massage: "Massage",
  driver: "Driver",
  restaurant: "Restaurant",
  late_checkout: "Later check-out",
  review_request: "Leave a review",
  guide: "Villa guide",
  concierge: "Write to us",
  info: "A short note",
};

export const HOW: Record<string, string> = {
  none: "Only on the stay page",
  in_app: "With a note in the guest's cabinet",
  email: "With an email",
};

export const WEIGHT: Record<string, string> = { low: "Can wait", normal: "Usual", high: "Important", urgent: "Show first" };

export const RULE_STATE: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft, not working", tone: "quiet" },
  active: { label: "Works", tone: "ok" },
  paused: { label: "On pause", tone: "warn" },
  archived: { label: "Removed", tone: "quiet" },
};

export const OFFER_STATE: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Guest sees it", tone: "ok" },
  clicked: { label: "Guest opened it", tone: "ok" },
  converted: { label: "Guest ordered", tone: "ok" },
  dismissed: { label: "Hidden", tone: "quiet" },
  expired: { label: "Time is over", tone: "quiet" },
};

export const RUN_STATE: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Waits for its time", tone: "quiet" },
  executed: { label: "Done", tone: "ok" },
  skipped: { label: "Skipped", tone: "warn" },
  failed: { label: "Did not work", tone: "danger" },
};

export const REVIEW_STATE: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Not sent yet", tone: "warn" },
  sent: { label: "Asked", tone: "ok" },
  clicked: { label: "Guest opened it", tone: "ok" },
  completed: { label: "Review is here", tone: "ok" },
  skipped: { label: "Not asked", tone: "quiet" },
  failed: { label: "Did not work", tone: "danger" },
};

const WHY: Record<string, string> = {
  rule_not_active: "The rule was off",
  booking_cancelled: "The booking was cancelled",
  booking_no_show: "The guest did not come",
  anchor_unresolvable: "We do not know the time to count from",
  scheduled_window_expired: "The time for it had passed",
  rule_does_not_apply: "The rule is not for this booking",
  missing_rule_or_booking: "The rule or the booking is gone",
  rule_org_mismatch: "The rule is not for this booking",
};

/** Automations write whole sentences here, older rules write keys. */
export const whySaid = (reason: string | null) => (reason ? (WHY[reason] ?? (/\s/.test(reason) ? reason : humanize(reason))) : null);

export const stateOf = (states: Record<string, { label: string; tone: Tone }>, key: string) => states[key] ?? { label: humanize(key), tone: "quiet" as Tone };

export function splitOffset(minutes: number): { n: number; unit: "minutes" | "hours" | "days"; side: "before" | "after" } {
  const m = Math.abs(minutes);
  const side = minutes < 0 ? "before" : "after";
  if (m > 0 && m % 1440 === 0) return { n: m / 1440, unit: "days", side };
  if (m > 0 && m % 60 === 0) return { n: m / 60, unit: "hours", side };
  return { n: m, unit: m === 0 ? "days" : "minutes", side };
}

export function whenSaid(anchor: string, minutes: number): string {
  const { n, unit, side } = splitOffset(minutes);
  const from = ANCHORS[anchor] ?? humanize(anchor);
  if (n === 0) return anchor === "check_in" || anchor === "check_out" ? `At ${from}` : `When ${from}`;
  return `${n} ${n === 1 ? unit.slice(0, -1) : unit} ${side} ${from}`;
}

/** Which part of the stay a time belongs to. */
export function stageOf(anchor: string, minutes: number): string {
  if (anchor === "booking_created" || anchor === "stay_token_issued") return "pre_arrival";
  if (anchor === "guest_checked_out") return "post_stay";
  if (anchor === "guest_arrived") return minutes < 720 ? "arrival_day" : "in_stay";
  if (anchor === "check_in") return minutes < -720 ? "pre_arrival" : minutes < 600 ? "arrival_day" : "in_stay";
  return minutes < -660 ? "pre_checkout" : minutes <= 60 ? "checkout_day" : "post_stay";
}
