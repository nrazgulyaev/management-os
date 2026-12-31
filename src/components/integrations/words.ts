import type { Tone } from "@/components/dashboard/work-page";

const HOURS = (min: number) => {
  const m = Math.abs(min);
  if (m < 60) return `${m} minutes`;
  if (m < 1440) return `${+(m / 60).toFixed(1)} ${m === 60 ? "hour" : "hours"}`;
  return `${+(m / 1440).toFixed(1)} ${m === 1440 ? "day" : "days"}`;
};

/** "2 hours before the check-in": arrival tasks count from the check-in, all others from the check-out. */
export function ruleTime(rule: { triggerEvent: string; taskCategory: string; dueOffsetMinutes: number; anchor: "check-in" | "check-out" }): string {
  return rule.dueOffsetMinutes === 0 ? `At the ${rule.anchor}` : `${HOURS(rule.dueOffsetMinutes)} ${rule.dueOffsetMinutes < 0 ? "before" : "after"} the ${rule.anchor}`;
}

/** "at 11:00 the same day", "at 14:00, 2 days earlier": the hour that many minutes from a clock time. */
export function clockAfter(clock: string, minutes: number): string {
  const [h, m] = clock.split(":").map(Number);
  const total = h! * 60 + m! + minutes;
  const days = Math.floor(total / 1440);
  const left = total - days * 1440;
  const n = Math.abs(days);
  const day = n === 0 ? " the same day" : n === 1 ? (days < 0 ? " the day before" : " the next day") : `, ${n} days ${days < 0 ? "earlier" : "later"}`;
  return `at ${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}${day}`;
}

export const RUN: Record<string, { label: string; tone: Tone }> = {
  created: { label: "Task made", tone: "ok" },
  skipped: { label: "Not needed", tone: "quiet" },
  failed: { label: "Did not work", tone: "danger" },
};

export const reasonOf = (reason: string | null): string => (reason === null ? "" : reason === "matching task already exists" ? "There was such a task already" : reason === "already executed" ? "The rule worked before" : reason);

/** How a stay read from a calendar link fits into ours. */
export const FIT: Record<string, { label: string; tone: Tone }> = {
  none: { label: "Fits", tone: "ok" },
  duplicate: { label: "We have it already", tone: "warn" },
  overlap: { label: "The nights are taken", tone: "danger" },
  blocked_date: { label: "The days are closed", tone: "warn" },
  unresolved: { label: "Needs a look", tone: "warn" },
};
