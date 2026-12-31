import { addDaysIso } from "@/features/availability/villa-availability";

/**
 * Does the guest's villa no longer change by itself? The other half of the rule is
 * `movableBookings` in calendar.ts: until this day the system may still give the
 * booking another villa of the type, so nobody outside the team is told which one it is.
 */
export function villaSettled(
  b: { salesTypeId: string | null; villaPinnedAt: Date | null; status: string; checkIn: string },
  settleDays: number | null,
  today: string,
): boolean {
  if (!b.salesTypeId || b.villaPinnedAt || !["confirmed", "tentative"].includes(b.status)) return true;
  return b.checkIn <= addDaysIso(today, settleDays ?? 0);
}

/** The day the guest is told. */
export const settledOn = (checkIn: string, settleDays: number): string => addDaysIso(checkIn, -settleDays);
