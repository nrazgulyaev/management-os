import { APP_TIME_ZONE } from "@/lib/timezone";

export function baliGreeting(now = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).format(now));
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** "Thursday 24 December" */
export function baliToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long" }).format(now);
}
