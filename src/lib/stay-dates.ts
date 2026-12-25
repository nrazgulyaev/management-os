import { APP_TIME_ZONE } from "@/lib/timezone";

const DAY = 86_400_000;

/** Today in Bali as YYYY-MM-DD. */
export function baliDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** "2026-04-25" → "25 Apr" */
export function stayDay(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(d);
}

export function nightsBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

export type StayPhase = "before" | "arrival" | "stay" | "departure" | "after";

export function stayPhase(checkIn: string, checkOut: string, today: string): StayPhase {
  if (today < checkIn) return "before";
  if (today === checkIn) return "arrival";
  if (today < checkOut) return "stay";
  return today === checkOut ? "departure" : "after";
}

/** "25 Apr, 14:30" in Bali time. */
export function stayMoment(at: string | Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
}
