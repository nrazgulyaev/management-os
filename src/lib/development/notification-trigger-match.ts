/** PROD-7 — pure trigger matching for the Dev OS notification dispatch job. */

export const MILESTONE_DUE_EVENTS = new Set<string>([
  "milestone_invoice_due",
  "milestone_overdue",
  "milestone_overdue_critical",
]);
export const OPEN_INVOICE_STATUSES = ["invoiced", "partially_paid", "overdue"];
const CRITICAL_OVERDUE_DEFAULT_DAYS = 30;

export function utcDay(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * Does a milestone `daysUntilDue` away (negative = overdue) match the rule?
 *  - invoice_due: due within `offset` days (default 3), not yet overdue.
 *  - overdue: at least `offset` days past due (default 1).
 *  - overdue_critical: at least `offset` days past due (default 30).
 */
export function milestoneDueMatches(
  event: string,
  offsetDays: number,
  daysUntilDue: number,
): boolean {
  const offset = Math.abs(offsetDays);
  switch (event) {
    case "milestone_invoice_due":
      return daysUntilDue >= 0 && daysUntilDue <= (offset || 3);
    case "milestone_overdue":
      return -daysUntilDue >= (offset || 1);
    case "milestone_overdue_critical":
      return -daysUntilDue >= (offset || CRITICAL_OVERDUE_DEFAULT_DAYS);
    default:
      return false;
  }
}
