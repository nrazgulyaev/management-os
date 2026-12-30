/**
 * THR: the yearly holiday allowance, Permenaker 6/2016.
 *   12 months or more of work: one month's pay. From 1 to 12 months: months ÷ 12 of it.
 *   Paid at least 7 days before the holiday; late payment costs 5% (art. 5 and 10).
 */
import { THR_HOLIDAYS, type ThrHoliday } from "@/lib/db/schema/payroll";

export const THR_HOLIDAY_NAMES: Record<ThrHoliday, string> = {
  idul_fitri: "Idul Fitri",
  nyepi: "Nyepi",
  natal: "Christmas",
  waisak: "Waisak",
  imlek: "Imlek",
};

/** Public holidays of 2027 (joint decree of three ministers). Christmas never moves. */
const KNOWN_DATES: Record<string, string> = {
  "imlek-2027": "2027-02-06",
  "nyepi-2027": "2027-03-08",
  "idul_fitri-2027": "2027-03-10",
  "waisak-2027": "2027-05-20",
};

export const isHoliday = (v: unknown): v is ThrHoliday => THR_HOLIDAYS.includes(v as ThrHoliday);

export const thrKey = (holiday: ThrHoliday, year: number | string) => `${holiday}-${year}`;

export function holidayDate(holiday: ThrHoliday, year: number, own: Record<string, string> = {}): string | null {
  const key = thrKey(holiday, year);
  return own[key] ?? (holiday === "natal" ? `${year}-12-25` : KNOWN_DATES[key]) ?? null;
}

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The last day to pay: 7 days before the holiday. */
export const payBy = (date: string) => addDays(date, -7);

export interface NextHoliday {
  holiday: ThrHoliday;
  year: number;
  /** Null while nobody has entered the date for that year. */
  date: string | null;
}

/** The holiday to prepare for. One that has passed stays for 30 days, so a late THR can still be posted. */
export function nextHoliday(holiday: ThrHoliday, today: string, own: Record<string, string> = {}): NextHoliday {
  const from = addDays(today, -30);
  const y = Number(from.slice(0, 4));
  const years = [y, y + 1, y + 2].map((year) => ({ holiday, year, date: holidayDate(holiday, year, own) }));
  // A date nobody entered is asked for only when no later one is known.
  return years.find((h) => h.date !== null && h.date >= from) ?? years.find((h) => h.date === null && h.year >= Number(today.slice(0, 4)))!;
}

/** Whole months worked by the given day. */
export function monthsWorked(hiredOn: string, on: string): number {
  const [y, m, d] = hiredOn.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = on.split("-").map(Number) as [number, number, number];
  // Hired on the 31st: the month is complete on the last day of a shorter month.
  const last = new Date(Date.UTC(y2, m2, 0)).getUTCDate();
  return Math.max(0, (y2 - y) * 12 + (m2 - m) - (d2 < Math.min(d, last) ? 1 : 0));
}

export type ThrReason = "full" | "part" | "no_start" | "too_new" | "left";

export interface ThrDue {
  amountMinor: bigint;
  /** 0 to 12. */
  months: number;
  reason: ThrReason;
}

export function thrDue(monthMinor: bigint, hiredOn: string | null, endedOn: string | null, date: string): ThrDue {
  // Whether somebody who left is still owed THR depends on the contract and on who ended it (art. 7).
  if (endedOn && endedOn < date) return { amountMinor: 0n, months: 0, reason: "left" };
  if (!hiredOn) return { amountMinor: monthMinor, months: 12, reason: "no_start" };
  const months = Math.min(12, monthsWorked(hiredOn, date));
  if (months >= 12) return { amountMinor: monthMinor, months, reason: "full" };
  if (months < 1) return { amountMinor: 0n, months: 0, reason: "too_new" };
  return { amountMinor: (monthMinor * BigInt(months) + 6n) / 12n, months, reason: "part" };
}
