import { addMonths } from "@/features/finance/month-pure";

/** Who holds a villa today, and the first day a new sole owner's income counts from. */
export interface VillaOwners {
  owners: { id: string; name: string; percent: number; startsOn: string }[];
  from: string;
}

/** What to do when the villa already has an owner. */
export const OWNER_CHANGES = ["together", "sold", "mistake"] as const;
export type OwnerChange = (typeof OWNER_CHANGES)[number];

const monthStart = (day: string) => `${day.slice(0, 7)}-01`;

/**
 * Statements take a month whole when the share covers any day of it, and leave out every
 * month before the share starts. So a villa counts from the month of its first booking,
 * or from this month, but never from days an earlier owner already had.
 */
export function firstDayFor(today: string, firstBooking: string | null, earlier: { endsOn: string | null }[]): string {
  const now = monthStart(today);
  if (earlier.some((e) => !e.endsOn)) return now;
  const start = firstBooking && firstBooking < now ? monthStart(firstBooking) : now;
  const last = earlier.map((e) => e.endsOn!).sort().at(-1);
  if (!last || last < start) return start;
  return last < now ? `${addMonths(last.slice(0, 7), 1)}-01` : now;
}

/** Months a sold villa can pass to its new owner from: this one and up to eleven back, always leaving the last owner at least one month. */
export function handoverMonths(today: string, currentStarts: string[]): string[] {
  const latest = [...currentStarts].sort().at(-1) ?? today;
  return Array.from({ length: 12 }, (_, i) => addMonths(today.slice(0, 7), -i)).filter((m) => m > latest.slice(0, 7));
}

export const ownersInWords = (o: VillaOwners["owners"]) =>
  o.length === 1 ? o[0]!.name : `${o.slice(0, -1).map((x) => x.name).join(", ")} and ${o.at(-1)!.name}`;
