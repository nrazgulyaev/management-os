import type { Tone } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";

/** Work the system does by itself, by its key: what it is called and what it does. */
const JOB: Record<string, [string, string]> = {
  calendar_sync_active_feeds: ["Read the calendar links", "Takes new stays from Airbnb, Booking.com and other calendars"],
  generate_preventive_tasks: ["Plan the regular care", "Makes tasks for the pool, garden and air conditioners when their day comes"],
  bridge_pending_material_usage: ["Count the materials used", "Puts what the team used on tasks into expenses"],
  scan_low_stock: ["Look at the stock", "Warns when something is running out"],
  deliver_pending_notifications: ["Send the messages", "Sends everything that waits to go to guests, owners and the team"],
  notification_digest_internal: ["Letter about the day", "Gathers the day into one message for the team"],
  ai_operations_summary_refresh: ["Morning overview by AI", "Writes a short overview of the day"],
  guest_request_attachment_cleanup: ["Clear unfinished photos", "Deletes guest photos that were never fully sent"],
  guest_journey_due_rules: ["Steps for guests", "Does the steps for guests that are due now"],
  guest_review_requests: ["Ask for reviews", "Prepares a request for a review after each stay"],
  owner_visible_events_rebuild: ["News for owners", "Refreshes what owners see about their villas"],
  direct_booking_hold_expiry: ["Free the held days", "Gives days back when nobody confirmed them in time"],
  direct_booking_deposit_expiry: ["Close unpaid prepayments", "Closes prepayments that were not paid in time"],
  statement_transparency_rebuild: ["Explain the statements", "Refreshes the details behind each owner statement"],
  owner_booking_projection_rebuild: ["Bookings for owners", "Refreshes the bookings and income owners see"],
  statement_preparer_monthly: ["Prepare the statements", "On the first day of the month looks for owners without a statement"],
  owner_intel_daily: ["Owners who need a call", "Each morning names owners and villas that need attention"],
  maintenance_sla_scan: ["Repairs that are late", "Marks repairs that take longer than promised"],
  owner_weekly_summaries: ["Weekly letter to owners", "Sends owners their week on Monday morning"],
};
export const jobName = (key: string) => JOB[key]?.[0] ?? String(humanize(key));
export const jobText = (key: string) => JOB[key]?.[1] ?? "";

export const RUN_STATE: Record<string, { label: string; tone: Tone }> = {
  running: { label: "Works now", tone: "warn" },
  success: { label: "Done", tone: "ok" },
  partial_success: { label: "Done in part", tone: "warn" },
  failed: { label: "Did not work", tone: "danger" },
  cancelled: { label: "Stopped", tone: "quiet" },
  skipped: { label: "Skipped", tone: "quiet" },
};
export const runState = (s: string) => RUN_STATE[s] ?? { label: String(humanize(s)), tone: "quiet" as const };

export const STARTED_BY: Record<string, string> = { cron: "By itself", manual: "By hand", system: "By itself", retry: "Tried again" };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "*\/5 * * * *" in words. Schedules are kept in Bali time. */
export function whenRuns(cron: string | null): string {
  if (!cron) return "Only by hand";
  const [min = "*", hour = "*", dom = "*", , dow = "*"] = cron.split(/\s+/);
  const every = /^\*\/(\d+)$/;
  if (hour === "*" && every.test(min)) return `Every ${min.match(every)![1]} minutes`;
  if (cron === "* * * * *") return "Every minute";
  if (every.test(hour)) return `Every ${hour.match(every)![1]} hours`;
  if (!/^\d+$/.test(hour) || !/^\d+$/.test(min)) return "On a schedule";
  const at = `${hour.padStart(2, "0")}:${min.padStart(2, "0")}`;
  if (/^\d$/.test(dow)) return `${DAYS[Number(dow) % 7]}s at ${at}`;
  if (dom === "1") return `On the 1st of the month at ${at}`;
  return `Every day at ${at}`;
}

export const howLong = (ms: number | null): string => (ms === null ? "" : ms < 1000 ? "under a second" : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);
