import { resolveIntervalDays, type Frequency } from "@/features/maintenance-intelligence/scheduling-pure";

/** How often a visit repeats: days on the screen, a frequency in the database. */
export const RHYTHMS: { days: number; label: string; frequency: Frequency }[] = [
  { days: 1, label: "Every day", frequency: "daily" },
  { days: 4, label: "Twice a week", frequency: "twice_weekly" },
  { days: 7, label: "Every week", frequency: "weekly" },
  { days: 14, label: "Every 2 weeks", frequency: "biweekly" },
  { days: 30, label: "Every month", frequency: "monthly" },
  { days: 60, label: "Every 2 months", frequency: "custom" },
  { days: 91, label: "Every 3 months", frequency: "quarterly" },
  { days: 182, label: "Every 6 months", frequency: "custom" },
  { days: 365, label: "Every year", frequency: "yearly" },
];

export const daysOf = (plan: { frequency: string; intervalDays: number | null }) =>
  resolveIntervalDays(plan.frequency as Frequency, plan.intervalDays);

/** The row to store for this many days. */
export function frequencyOf(days: number): { frequency: Frequency; intervalDays: number | null } {
  const known = RHYTHMS.find((r) => r.days === days && r.frequency !== "custom");
  return known ? { frequency: known.frequency, intervalDays: null } : { frequency: "custom", intervalDays: days };
}

export const rhythmLabel = (days: number) => RHYTHMS.find((r) => r.days === days)?.label ?? `Every ${days} days`;
