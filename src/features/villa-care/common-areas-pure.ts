/** Cleaning of the paths, gates and other shared places of a complex. */
export const COMMON_AREAS = { taskTypeKey: "common_area_cleaning", label: "Common area cleaning", minutes: 90, from: "08:00" } as const;

/** 0 is "not planned". */
export const COMMON_RHYTHMS = [
  { days: 1, label: "Every day" },
  { days: 2, label: "Every 2 days" },
  { days: 3, label: "Every 3 days" },
  { days: 7, label: "Every week" },
  { days: 0, label: "Not planned" },
] as const;

/** The row to store for this many days. */
export const commonFrequency = (days: number): { frequency: string; intervalDays: number | null } =>
  days === 1 ? { frequency: "daily", intervalDays: null } : days === 7 ? { frequency: "weekly", intervalDays: null } : { frequency: "custom", intervalDays: days };

export const commonDays = (row: { status: string; frequency: string; intervalDays: number | null }): number =>
  row.status !== "active" ? 0 : row.frequency === "daily" ? 1 : row.frequency === "weekly" ? 7 : (row.intervalDays ?? 1);

/** The hours a task is planned for: it is due when they end. */
export const commonDue = (date: string, from: string = COMMON_AREAS.from) => new Date(Date.parse(`${date}T${from}:00+08:00`) + COMMON_AREAS.minutes * 60_000);
