/**
 * Capital-raise pure logic. All money is bigint USD minor units (cents).
 */

export const STAGES = ["contacted", "interested", "soft_circled", "committed", "declined"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  contacted: "Contacted",
  interested: "Interested",
  soft_circled: "Soft-circled",
  committed: "Committed (verbal)",
  declined: "Declined",
};

/** Suggested probability when a prospect enters a stage (user may override). */
export const DEFAULT_PROBABILITY: Record<Stage, number> = {
  contacted: 10,
  interested: 25,
  soft_circled: 50,
  committed: 90,
  declined: 0,
};

export function isStage(s: string): s is Stage {
  return (STAGES as readonly string[]).includes(s);
}

/** Parse a USD major-units string ("12,500.50") into cents; null when invalid. */
export function parseUsdToMinor(input: string): bigint | null {
  const s = input.trim().replace(/[,\s]/g, "").replace(/^\$/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * 100n + BigInt((frac + "00").slice(0, 2));
}

/** amount × pct / 100, rounded half-up, exact in bigint. */
export function weightedMinor(amountMinor: bigint, probabilityPct: number): bigint {
  const p = BigInt(Math.max(0, Math.min(100, Math.round(probabilityPct))));
  return (amountMinor * p + 50n) / 100n;
}

export interface PipelineRow {
  amountMinor: bigint;
  probabilityPct: number;
  stage: Stage;
  /** True once converted to a real commitment (then it counts as committed, not pipeline). */
  converted: boolean;
}

export interface PipelineTotals {
  unweightedMinor: bigint;
  weightedMinor: bigint;
  count: number;
}

/** Open pipeline = not declined and not yet converted. */
export function pipelineTotals(rows: PipelineRow[]): PipelineTotals {
  let unweighted = 0n;
  let weighted = 0n;
  let count = 0;
  for (const r of rows) {
    if (r.converted || r.stage === "declined") continue;
    unweighted += r.amountMinor;
    weighted += weightedMinor(r.amountMinor, r.probabilityPct);
    count++;
  }
  return { unweightedMinor: unweighted, weightedMinor: weighted, count };
}

const max0 = (n: bigint) => (n > 0n ? n : 0n);

export interface CapacityInput {
  targetMinor: bigint | null;
  committedMinor: bigint;
  pipeline: PipelineTotals;
}
export interface Capacity {
  /** target - committed (null when no target). Can be negative = over-subscribed. */
  uncommittedMinor: bigint | null;
  /** target - committed - weighted soft-circles */
  uncoveredWeightedMinor: bigint | null;
  /** target - committed - unweighted soft-circles */
  uncoveredUnweightedMinor: bigint | null;
}
export function computeCapacity(i: CapacityInput): Capacity {
  if (i.targetMinor === null) {
    return { uncommittedMinor: null, uncoveredWeightedMinor: null, uncoveredUnweightedMinor: null };
  }
  const base = i.targetMinor - i.committedMinor;
  return {
    uncommittedMinor: base,
    uncoveredWeightedMinor: base - i.pipeline.weightedMinor,
    uncoveredUnweightedMinor: base - i.pipeline.unweightedMinor,
  };
}

export type NeedSource = "feasibility_baseline" | "project_budget" | "none";

export interface GapInput {
  needMinor: bigint | null;
  /** capital actually received (drawdowns received + capital-call receipts). */
  receivedMinor: bigint;
  /** signed commitments total (non-cancelled). */
  committedMinor: bigint;
  /** probability-weighted open soft-circles. */
  expectedMinor: bigint;
}
export interface GapResult {
  needMinor: bigint | null;
  receivedMinor: bigint;
  /** committed but not yet received */
  committedUncalledMinor: bigint;
  expectedMinor: bigint;
  /** remaining unfunded need; 0 when covered */
  gapMinor: bigint | null;
  /** amount by which coverage exceeds need (0 otherwise) */
  surplusMinor: bigint | null;
  coveragePct: number | null;
}
export function computeFundingGap(i: GapInput): GapResult {
  // Received can never exceed what is committed in a healthy ledger; if it does
  // (data entered out of order) treat the larger as the committed base so the
  // stack never double counts.
  const committedBase = i.committedMinor > i.receivedMinor ? i.committedMinor : i.receivedMinor;
  const committedUncalled = committedBase - i.receivedMinor;
  const covered = committedBase + i.expectedMinor;
  if (i.needMinor === null) {
    return {
      needMinor: null,
      receivedMinor: i.receivedMinor,
      committedUncalledMinor: committedUncalled,
      expectedMinor: i.expectedMinor,
      gapMinor: null,
      surplusMinor: null,
      coveragePct: null,
    };
  }
  const gap = max0(i.needMinor - covered);
  const surplus = max0(covered - i.needMinor);
  const coveragePct = i.needMinor > 0n ? Number((covered * 10000n) / i.needMinor) / 100 : null;
  return {
    needMinor: i.needMinor,
    receivedMinor: i.receivedMinor,
    committedUncalledMinor: committedUncalled,
    expectedMinor: i.expectedMinor,
    gapMinor: gap,
    surplusMinor: surplus,
    coveragePct,
  };
}

export function fmtUsdMinor(minor: bigint | null): string {
  if (minor === null) return "—";
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}$${whole}${frac === "00" ? "" : "." + frac}`;
}
