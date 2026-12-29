import { readinessBlocksCheckin } from "./readiness";
import type { CheckinStatus } from "./state-machine";

/** Why the guest does not see the door code yet. */
export type KeyState =
  | { open: true }
  | { open: false; why: "not_submitted" | "in_review" | "before_day" | "villa_not_ready" | "ended" };

/**
 * When the door code may be shown in the guest cabinet. The team can approve a
 * check-in days ahead, so the code itself waits for the arrival day and for the
 * previous guests and the cleaners to be out of the villa.
 */
export function keyState(input: {
  status: CheckinStatus;
  bookingStatus: string;
  checkIn: string;
  checkOut: string;
  /** Today in Bali, YYYY-MM-DD. */
  today: string;
  readiness: string | null | undefined;
}): KeyState {
  if (["checked_out", "cancelled", "no_show"].includes(input.bookingStatus) || input.today > input.checkOut) return { open: false, why: "ended" };
  if (input.status === "submitted" || input.status === "approved") return { open: false, why: "in_review" };
  if (input.status !== "code_issued") return { open: false, why: "not_submitted" };
  // The guest is inside: "occupied" is about this guest now.
  if (input.bookingStatus === "checked_in") return { open: true };
  if (input.today < input.checkIn) return { open: false, why: "before_day" };
  if (readinessBlocksCheckin(input.readiness)) return { open: false, why: "villa_not_ready" };
  return { open: true };
}

/** Adults (0-based) with no passport or ID yet. A desk scan covers the first adult. */
export function adultsWithoutId(adults: number, slotsOnFile: readonly number[], hasDeskScan: boolean): number[] {
  return Array.from({ length: Math.max(1, adults) }, (_, i) => i).filter((i) => !slotsOnFile.includes(i) && !(i === 0 && hasDeskScan));
}

/** "HH:MM" in Bali time, or null when the guest does not know yet. */
export function arrivalClock(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null;
}
