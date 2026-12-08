/**
 * Retention (holdback) on vendor bills — Phase 4 #4. Pure, unit-testable.
 *
 * A contractor bill can hold back a percentage of its subtotal (net of tax)
 * until the work is accepted. Amounts are minor units of the bill currency.
 *
 *   held         = retention - released          (not payable yet)
 *   payable cap  = total - held                   (most that may be paid)
 *   payable now  = cap - paid                     (what the form offers)
 */

const ZERO = BigInt(0);
const max0 = (v: bigint) => (v > ZERO ? v : ZERO);

/** Max retention % accepted (mirrors the 0193 CHECK). */
export const MAX_RETENTION_PERCENT = 50;

/**
 * Retention amount for a bill: floor(subtotal × percent / 100), computed in
 * basis points so 2-decimal percents are exact; never more than the total.
 */
export function computeRetentionMinor(
  subtotalMinor: bigint,
  totalMinor: bigint,
  percent: number,
): bigint {
  if (!(percent > 0) || subtotalMinor <= ZERO) return ZERO;
  if (percent > MAX_RETENTION_PERCENT) {
    throw new Error(`Retention cannot exceed ${MAX_RETENTION_PERCENT}%.`);
  }
  const bps = BigInt(Math.round(percent * 100));
  const r = (subtotalMinor * bps) / BigInt(10_000);
  return r > totalMinor ? max0(totalMinor) : r;
}

export interface RetentionState {
  totalMinor: bigint;
  paidMinor: bigint;
  retentionMinor: bigint;
  retentionReleasedMinor: bigint;
}

export function heldRetentionMinor(s: RetentionState): bigint {
  return max0(s.retentionMinor - s.retentionReleasedMinor);
}

/** Most the bill may have paid in total right now. */
export function payableCapMinor(s: RetentionState): bigint {
  return max0(s.totalMinor - heldRetentionMinor(s));
}

/** What can be paid right now (excludes held retention). */
export function payableNowMinor(s: RetentionState): bigint {
  return max0(payableCapMinor(s) - s.paidMinor);
}

/**
 * Display label: a bill paid up to its cap with retention still held is
 * "partial_paid" in the status column, but is really "retention held".
 */
export function isAwaitingRetentionRelease(s: RetentionState): boolean {
  return heldRetentionMinor(s) > ZERO && payableNowMinor(s) === ZERO;
}

/** Outstanding that is actually DUE (for aging): total − paid − held. */
export function dueOutstandingMinor(s: RetentionState): bigint {
  return max0(s.totalMinor - s.paidMinor - heldRetentionMinor(s));
}
