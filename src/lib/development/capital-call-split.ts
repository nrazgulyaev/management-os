/**
 * Pure helper for the capital-call receipt -> wallet credit (migration 0230).
 * No I/O: unit-testable. All amounts are bigint USD MINOR units (cents).
 */

export interface SplitCommitment {
  id: string;
  /** committed_amount_usd_minor */
  committedUsdMinor: bigint;
}

export interface SplitShare {
  commitmentId: string;
  cents: bigint;
}

/**
 * Splits a received amount across an investor's active commitments on a
 * project, pro-rata by committed USD, in exact integer arithmetic. The shares
 * ALWAYS sum to `totalCents` (remainder cents go to the largest commitment;
 * ties break on id so the result is deterministic). Zero shares are dropped.
 */
export function splitReceiptAcrossCommitments(
  totalCents: bigint,
  commitments: readonly SplitCommitment[],
): SplitShare[] {
  if (totalCents <= 0n || commitments.length === 0) return [];
  const sorted = [...commitments].sort((a, b) =>
    a.committedUsdMinor === b.committedUsdMinor
      ? a.id < b.id
        ? -1
        : 1
      : a.committedUsdMinor > b.committedUsdMinor
        ? -1
        : 1,
  );
  const sum = sorted.reduce((n, c) => n + (c.committedUsdMinor > 0n ? c.committedUsdMinor : 0n), 0n);
  const shares: SplitShare[] =
    sum > 0n
      ? sorted.map((c) => ({
          commitmentId: c.id,
          cents: (totalCents * (c.committedUsdMinor > 0n ? c.committedUsdMinor : 0n)) / sum,
        }))
      : // Degenerate (no committed USD recorded): everything to the first commitment.
        sorted.map((c, i) => ({ commitmentId: c.id, cents: i === 0 ? totalCents : 0n }));
  const assigned = shares.reduce((n, s) => n + s.cents, 0n);
  shares[0]!.cents += totalCents - assigned;
  return shares.filter((s) => s.cents > 0n);
}
