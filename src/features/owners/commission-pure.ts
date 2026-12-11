/**
 * Effective-dated owner commission (migration 0202) — pure resolution.
 *
 * A statement period uses the rate in effect on its FIRST day: the latest rate
 * whose effective_from <= periodStart. A change dated mid-period therefore
 * starts with the NEXT period — issued or regenerated past statements never
 * pick up a later rate. With no dated rate, the legacy owners.commission_pct
 * applies; with neither, the caller's default (20%).
 */

export interface DatedCommission {
  /** FRACTION in [0,1]. */
  commissionPct: number;
  /** YYYY-MM-DD */
  effectiveFrom: string;
}

export function commissionAsOf(
  rates: readonly DatedCommission[],
  asOf: string,
  legacyFraction: number | null,
): number | null {
  let best: DatedCommission | null = null;
  for (const r of rates) {
    if (r.effectiveFrom <= asOf && (!best || r.effectiveFrom > best.effectiveFrom)) best = r;
  }
  if (best) return best.commissionPct;
  // A dated history exists but every row starts later: before the first dated
  // change the legacy value (if any) was the rate in force.
  return legacyFraction;
}

/** Next scheduled change strictly after `asOf`, for "from <date>: X%" hints. */
export function nextScheduledCommission(
  rates: readonly DatedCommission[],
  asOf: string,
): DatedCommission | null {
  let next: DatedCommission | null = null;
  for (const r of rates) {
    if (r.effectiveFrom > asOf && (!next || r.effectiveFrom < next.effectiveFrom)) next = r;
  }
  return next;
}

/** "2026-12" | "2026-12-01" | Date-ish → "YYYY-MM-DD" (first of month for YYYY-MM). */
export function toAsOfDate(value: string): string {
  const v = String(value).trim();
  if (/^\d{4}-\d{2}$/.test(v)) return `${v}-01`;
  return v.slice(0, 10);
}
