/** Largest single trial extension a platform admin can grant (one year). */
export const MAX_TRIAL_EXTENSION_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * New trial end after extending by `days`, counted from the later of the
 * current trial end and `now` — so extending a lapsed trial gives the org
 * `days` of real access instead of a date still in the past.
 */
export function extendedTrialEnd(
  currentEnd: Date | null,
  days: number,
  now: Date,
): Date {
  const base = Math.max(currentEnd?.getTime() ?? 0, now.getTime());
  return new Date(base + days * DAY_MS);
}
