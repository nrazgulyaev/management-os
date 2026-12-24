/** When an automatic task of a booking is due. Times of a stay are Bali clock times. */

import { baliInstant } from "@/features/guest-journey/rules-pure";

export function automationDue(
  booking: { checkIn: string; checkOut: string },
  rule: { taskCategory: string; triggerEvent: string; dueOffsetMinutes: number },
  times: { checkIn: string; checkOut: string },
): { day: string; dueAt: Date } {
  const arrival = rule.taskCategory === "inspection" || rule.triggerEvent === "checkin_due";
  const day = arrival ? booking.checkIn : booking.checkOut;
  const clock = (arrival ? times.checkIn : times.checkOut).slice(0, 5);
  return { day, dueAt: new Date(baliInstant(day, clock).getTime() + rule.dueOffsetMinutes * 60_000) };
}
