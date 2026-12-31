/** When an automatic task of a booking is due. Times of a stay are Bali clock times. */

import { baliInstant } from "@/features/guest-journey/rules-pure";
import { baliDate } from "@/lib/stay-dates";

export type Anchor = "check-in" | "check-out";

/** Which end of the stay a rule counts from. The first rules did not say it: their inspections count from the arrival. */
export const ruleAnchor = (rule: { taskCategory: string; triggerEvent: string }): Anchor =>
  rule.triggerEvent === "checkin_due" || (rule.triggerEvent !== "checkout_due" && rule.taskCategory === "inspection") ? "check-in" : "check-out";

export function automationDue(
  booking: { checkIn: string; checkOut: string },
  rule: { taskCategory: string; triggerEvent: string; dueOffsetMinutes: number },
  times: { checkIn: string; checkOut: string },
): { day: string; dueAt: Date } {
  const arrival = ruleAnchor(rule) === "check-in";
  const clock = (arrival ? times.checkIn : times.checkOut).slice(0, 5);
  const dueAt = new Date(baliInstant(arrival ? booking.checkIn : booking.checkOut, clock).getTime() + rule.dueOffsetMinutes * 60_000);
  return { day: baliDate(dueAt), dueAt };
}
