/** Days, months and the included number of cleanings. No I/O. */

/** The last day of "2026-12". */
export function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
}
export const daysInMonth = (month: string) => Number(monthEnd(month).slice(8));

/**
 * Cleanings a villa has in its service charge for one month. A month is not a whole number
 * of weeks, so a part of a cleaning is rounded up, in the owner's favour.
 */
export const includedCleanings = (perWeek: number, month: string) => Math.max(0, Math.ceil((perWeek * daysInMonth(month)) / 7 - 1e-9));

/** Days of the month between two dates, both included; an open end means no limit. */
export function daysWithin(month: string, from: string | null, to: string | null): number {
  const first = `${month}-01`;
  const last = monthEnd(month);
  const a = from && from > first ? from : first;
  const b = to && to < last ? to : last;
  return a > b ? 0 : Number(b.slice(8)) - Number(a.slice(8)) + 1;
}

/** Does something done every `every` months from `first` fall on this month? */
export function dueIn(month: string, every: number, first: string | null): boolean {
  if (every <= 1 && !first) return true;
  if (!first) return false;
  const at = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7));
  const gone = at(month) - at(first);
  return gone >= 0 && gone % every === 0;
}
