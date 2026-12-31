/** The owner's calendar: what takes a night and which nights the owner may ask for. Pure. */
import { isUnlimited } from "@/features/owner-stays/policy";

export type NightKind = "guest" | "mine" | "asked" | "closed";

export interface CalendarRange {
  /** Nights [from, to). */
  from: string;
  to: string;
  kind: NightKind;
  label: string;
  /** The stay request behind it. */
  requestId?: string;
}

export interface CalendarVilla {
  id: string;
  code: string;
  name: string | null;
  ranges: CalendarRange[];
  /** Null while no agreement or rule sets it. */
  freeNights: number | null;
  /** Free nights already taken, by year. */
  used: Record<string, number>;
  /** The company may move a guest to a similar villa for the owner. */
  canMoveGuests: boolean;
  /** The rental pool of the villa today; null when it earns on its own. */
  pool: { name: string; others: number } | null;
}

/** How far ahead an owner can look and ask. */
export const MONTHS_AHEAD = 18;

const DAY = 86_400_000;
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const addMonths = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
export const daysIn = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** The last night one can still choose is the one before this day. */
export const horizon = (today: string) => `${addMonths(today.slice(0, 7), MONTHS_AHEAD)}-01`;

const FIRST: NightKind[] = ["guest", "mine", "closed", "asked"];

export function nightOf(ranges: CalendarRange[], day: string): CalendarRange | null {
  const on = ranges.filter((r) => r.from <= day && day < r.to);
  return on.sort((a, b) => FIRST.indexOf(a.kind) - FIRST.indexOf(b.kind))[0] ?? null;
}

const WHY: Record<NightKind, string> = {
  guest: "A guest is booked on some of these nights.",
  mine: "You already have a stay on some of these nights.",
  asked: "You have already asked for some of these nights.",
  closed: "The villa is closed on some of these nights.",
};

/** Why these dates cannot be asked for; null when they can. The server checks the same again. */
export function stayProblem(villa: Pick<CalendarVilla, "ranges" | "canMoveGuests">, from: string, to: string, today: string): string | null {
  if (from < today) return "These dates have already passed.";
  if (to <= from) return "The day you leave must come after the day you arrive.";
  if (to > horizon(today)) return `Dates can be chosen up to ${MONTHS_AHEAD} months ahead.`;
  const hit = villa.ranges.filter((r) => r.from < to && from < r.to && !(r.kind === "guest" && villa.canMoveGuests)).sort((a, b) => FIRST.indexOf(a.kind) - FIRST.indexOf(b.kind))[0];
  return hit ? WHY[hit.kind] : null;
}

/** The owner lives there as long as they like. */
export const noLimit = (villa: Pick<CalendarVilla, "freeNights">) => isUnlimited(villa.freeNights);

/** Free nights left in a year; null when the number is not agreed. */
export function freeLeft(villa: Pick<CalendarVilla, "freeNights" | "used">, year: string): number | null {
  return villa.freeNights === null ? null : Math.max(0, villa.freeNights - (villa.used[year] ?? 0));
}

/** Where a range sits in a month, in half days: people leave and arrive around noon. Null when outside. */
export function barIn(ym: string, r: Pick<CalendarRange, "from" | "to">): { start: number; end: number } | null {
  const first = `${ym}-01`;
  const n = daysIn(ym);
  const at = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY) * 2 + 1;
  const start = Math.max(0, at(r.from));
  const end = Math.min(n * 2, at(r.to));
  return start < end ? { start, end } : null;
}
