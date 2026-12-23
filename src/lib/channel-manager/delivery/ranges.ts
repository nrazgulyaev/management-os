import { addDaysIso } from "@/features/availability/villa-availability";
import type { NightRange } from "./transport";

/** Pure helpers for nights and ranges [from, to). */

/** Overlapping and touching ranges become one. */
export function mergeRanges(ranges: ReadonlyArray<NightRange>): NightRange[] {
  const out: NightRange[] = [];
  for (const r of [...ranges].sort((a, b) => (a.from < b.from ? -1 : 1))) {
    const last = out.at(-1);
    if (last && r.from <= last.to) {
      if (r.to > last.to) last.to = r.to;
    } else out.push({ from: r.from, to: r.to });
  }
  return out;
}

/** Consecutive nights with the same value become one range. Nights must be in order. */
export function compressNights<T extends { date: string }>(
  nights: ReadonlyArray<T>,
  same: (a: T, b: T) => boolean,
): Array<NightRange & { value: T }> {
  const out: Array<NightRange & { value: T }> = [];
  for (const n of nights) {
    const last = out.at(-1);
    if (last && last.to === n.date && same(last.value, n)) last.to = addDaysIso(n.date, 1);
    else out.push({ from: n.date, to: addDaysIso(n.date, 1), value: n });
  }
  return out;
}

export const covers = (outer: ReadonlyArray<NightRange>, r: NightRange): boolean =>
  outer.some((o) => o.from <= r.from && r.to <= o.to);

export const overlaps = (a: NightRange, b: NightRange): boolean => a.from < b.to && b.from < a.to;

const FIRST_RETRY_MS = 30_000;
const LONGEST_RETRY_MS = 60 * 60_000;
export const MAX_ATTEMPTS = 8;

/** 30 s, 1 min, 2 min … up to an hour, give or take 20% so that retries spread out. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.8 + random() * 0.4));
}
