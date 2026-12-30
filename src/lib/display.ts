import { APP_TIME_ZONE } from "@/lib/timezone";

/** Stored code → words: "partially_paid" → "Partially paid". Other values pass through. */
export function humanize<T>(value: T): T | string {
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9]*([_ .-][A-Za-z0-9]+)*$/.test(value)) return value;
  if (value === "ac") return "Air conditioning";
  if (/[A-Z]/.test(value.slice(1)) && !/^[A-Z]+(_[A-Z]+)+$/.test(value)) return value;
  const words = (/^[A-Z]+_/.test(value) ? value.toLowerCase() : value).replace(/[_.]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type Moment = unknown;

const DAY = new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short", year: "numeric" });
const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// Postgres prints a time as "2026-12-25 05:32:46+00"; JavaScript wants a T and "+00:00".
function parse(value: Moment): Date | null {
  if (!(value instanceof Date) && !(typeof value === "string" && /^\d{4}-\d\d-\d\d/.test(value))) return null;
  const d = new Date(typeof value === "string" ? value.replace(/^(\d{4}-\d\d-\d\d) (\d)/, "$1T$2").replace(/(T.*[+-]\d\d)$/, "$1:00") : value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "23 Dec 2026", Bali calendar. Text that is not a date stays as it is; nothing becomes a dash. */
export function showDate(value: Moment): string {
  const d = parse(value);
  return d ? DAY.format(d) : value == null || value === "" ? "—" : String(value);
}

/** "23 Dec 2026, 14:07" in Bali time; a plain date shows without a time. */
export function showMoment(value: Moment): string {
  const d = parse(value);
  if (!d || (typeof value === "string" && value.length === 10)) return showDate(value);
  return `${DAY.format(d)}, ${TIME.format(d)}`;
}
