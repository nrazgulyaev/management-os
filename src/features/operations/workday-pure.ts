/**
 * One person's working day: hours, ways between villas, how much fits. The
 * cleaning plan and the care of pools and gardens both count with this, so a
 * day is full for both by the same rules. Pure. Times are minutes of the Bali day.
 */

import { nightsBetween } from "@/lib/stay-dates";

export interface WorkNorms {
  /** HH:MM */
  opens: string;
  closes: string;
  breakMinutes: number;
  /** To the next villa of the same complex, and to another complex. */
  walkMinutes: number;
  driveMinutes: number;
  /** Villas of 1, 2, 3, and 4 or more bedrooms. */
  checkoutMinutes: number[];
  stayMinutes: number[];
  /** Null: villas are cleaned during a stay only when somebody asks. */
  stayEveryDays: number | null;
  /** The same for an owner who stays in the own villa. */
  ownerStayEveryDays: number | null;
  /** The most one person does in a day. */
  cleaningsPerDay: number;
  poolPerDay: number;
  gardenPerDay: number;
  acPerDay: number;
}

/** Seven hours of work with an hour of rest: the legal day of a six-day week in Indonesia. */
export const DEFAULT_NORMS: WorkNorms = {
  opens: "08:00",
  closes: "16:00",
  breakMinutes: 60,
  walkMinutes: 10,
  driveMinutes: 25,
  checkoutMinutes: [90, 120, 180, 240],
  stayMinutes: [45, 60, 90, 120],
  stayEveryDays: null,
  ownerStayEveryDays: null,
  cleaningsPerDay: 4,
  poolPerDay: 4,
  gardenPerDay: 3,
  acPerDay: 3,
};

export const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + (m || 0);
};
export const clockOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Minutes of work in a day, the ways between villas included. */
export const workMinutes = (n: Pick<WorkNorms, "opens" | "closes" | "breakMinutes">) => Math.max(0, minutesOf(n.closes) - minutesOf(n.opens) - n.breakMinutes);

/** The norm for a villa of this size; a villa with no bedrooms written down counts as two. */
export const bySize = (minutes: number[], bedrooms: number) => minutes[Math.min(Math.max(bedrooms || 2, 1), 4) - 1]!;

/** Counted from the arrival, up to the last full day; the day of leaving has the check-out cleaning. */
export const stayCleaningDue = (every: number | null, checkIn: string, checkOut: string, day: string): boolean =>
  every !== null && day > checkIn && day < checkOut && nightsBetween(checkIn, day) % every === 0;

export interface DayOff {
  weekdays: number[];
  awayFrom: string | null;
  awayTo: string | null;
}

export function isOff(off: DayOff | undefined, date: string): boolean {
  if (!off) return false;
  if (off.awayFrom && off.awayTo && off.awayFrom <= date && date <= off.awayTo) return true;
  return off.weekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay());
}

export interface Span {
  from: number;
  to: number;
  /** The complex; a span without one is taken as nearby. */
  place?: string;
}

export const wayBetween = (n: Pick<WorkNorms, "walkMinutes" | "driveMinutes">) => (a?: string, b?: string) => (a && b && a !== b ? n.driveMinutes : n.walkMinutes);

/** The earliest start for `length` between what the person already has. */
export function firstGap(busy: Span[], from: number, length: number, way: (a?: string, b?: string) => number, place?: string): number {
  let at = from;
  for (const b of [...busy].sort((x, y) => x.from - y.from)) {
    const w = way(b.place, place);
    if (at + length + w <= b.from) break;
    if (b.to + w > at) at = b.to + w;
  }
  return at;
}

/** Work and ways of a day, as counted against `workMinutes`. */
export function spent(busy: Span[], way: (a?: string, b?: string) => number): number {
  const day = [...busy].sort((x, y) => x.from - y.from);
  return day.reduce((n, s, i) => n + (s.to - s.from) + (i > 0 ? way(day[i - 1]!.place, s.place) : 0), 0);
}
