import "server-only";

import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { requireInvestorSession } from "@/lib/investor-portal/session";
import {
  commitmentResidual,
  computeLpFundAnalytics,
  type DatedCashflowMinor,
  type LpFundAnalytics,
} from "@/features/investors/lp-fund-analytics";

/**
 * INVESTOR PORTAL — fund-level analytics loader.
 *
 * Read-only, scoped to the calling investor via requireInvestorSession()
 * + an explicit investor_id filter in every WHERE clause (defense-in-
 * depth alongside RLS 0039, mirroring src/lib/investor-portal/queries.ts
 * and gp-economics-queries.ts). NO cross-investor data is ever read.
 *
 * Builds the LP's EXACT dated cashflow series from the canonical
 * sources and hands it to the pure `computeLpFundAnalytics`:
 *
 *   - Capital calls OUT  → capital_drawdowns where status = 'received',
 *     dated by received_at (the value-date the LP actually paid in).
 *     Signed NEGATIVE (cash leaves the LP).
 *   - Distributions IN   → distribution_allocations on COMPLETED
 *     distributions, dated by distributions.effective_date.
 *     Signed POSITIVE (cash returns to the LP).
 *   - Reinvested money   → wallet_reinvest_in on the receiving
 *     commitment. It was already counted as a distribution, so putting
 *     it to work again is a new contribution. Signed NEGATIVE.
 *   - Residual NAV       → the LP's part of each project's latest
 *     valuation (investor_nav_snapshots), by commitment size, carried
 *     forward for money moved since. See `commitmentResidual`.
 *
 * No migration: every field already exists. No writes — pure analytics.
 */

const toBig = (v: unknown): bigint => {
  if (v === null || v === undefined) return 0n;
  try {
    return BigInt(String(v).split(".")[0]);
  } catch {
    return 0n;
  }
};

/** ISO date (YYYY-MM-DD) from a timestamp/date column value. */
const toIsoDate = (v: unknown): string => {
  if (v === null || v === undefined) return new Date().toISOString().slice(0, 10);
  const s = String(v);
  // Already a YYYY-MM-DD date column.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
};

export interface LpFundAnalyticsResult {
  analytics: LpFundAnalytics;
  /** ISO timestamp the analytics were computed. */
  computedAt: string;
  /** Number of received capital calls in the series. */
  callCount: number;
  /** Number of completed distributions in the series. */
  distributionCount: number;
  /** Date of the latest project valuation used, null when none was. */
  valuedAt: string | null;
  /** Money moved after that valuation (calls add, distributions subtract). */
  movedSinceValuationMinor: bigint;
  /** True when some of the value is capital carried at cost. */
  hasUnvalued: boolean;
  /** The same position with the share worth 25% more and 25% less. */
  sensitivity: { up: LpFundAnalytics; down: LpFundAnalytics };
}

const NO_ANALYTICS = computeLpFundAnalytics({ cashflows: [] });

const EMPTY_RESULT: LpFundAnalyticsResult = {
  analytics: NO_ANALYTICS,
  computedAt: new Date().toISOString(),
  callCount: 0,
  distributionCount: 0,
  valuedAt: null,
  movedSinceValuationMinor: 0n,
  hasUnvalued: false,
  sensitivity: { up: NO_ANALYTICS, down: NO_ANALYTICS },
};

/**
 * Load + compute the calling investor's fund-level analytics.
 * Returns a zeroed/empty result (analytics.isEmpty === true) when the
 * DB is unavailable or the LP has no contributions yet.
 */
export async function loadLpFundAnalytics(input?: {
  targetIrr?: number;
  /** Only this commitment; it must belong to the calling investor. */
  commitmentId?: string;
}): Promise<LpFundAnalyticsResult> {
  const session = await requireInvestorSession();
  const db = getDb();
  if (!db) return EMPTY_RESULT;

  const computedAt = new Date();
  const only = input?.commitmentId
    ? sql`AND cc.id = ${input.commitmentId}::uuid`
    : sql``;

  const [callRows, distRows, positionRows] = await Promise.all([
    // 1) Capital calls OUT — received drawdowns, dated by received_at, and
    //    money reinvested from another commitment.
    db.execute(sql`
      SELECT cc.id AS commitment_id,
             coalesce(d.received_at, d.requested_at) AS flow_date,
             d.amount_usd_minor AS amount_minor
        FROM capital_drawdowns d
        JOIN capital_commitments cc ON cc.id = d.commitment_id
       WHERE cc.investor_id = ${session.investorId}
         AND d.status = 'received'
         ${only}
      UNION ALL
      SELECT cc.id, wt.occurred_at, wt.amount_usd_minor
        FROM wallet_transactions wt
        JOIN capital_commitments cc ON cc.id = wt.commitment_id
       WHERE cc.investor_id = ${session.investorId}
         AND wt.transaction_type = 'wallet_reinvest_in'
         ${only}
    `),
    // 2) Distributions IN — completed distributions, dated by effective_date,
    //    using THIS investor's actual per-allocation share (exact cents).
    db.execute(sql`
      SELECT cc.id AS commitment_id,
             dist.effective_date AS flow_date,
             a.total_amount_usd_minor AS amount_minor,
             a.capital_return_amount_usd_minor AS capital_minor
        FROM distribution_allocations a
        JOIN distributions dist ON dist.id = a.distribution_id
        JOIN capital_commitments cc ON cc.id = a.commitment_id
       WHERE cc.investor_id = ${session.investorId}
         AND dist.status = 'completed'
         ${only}
    `),
    // 3) The commitments with their part of the latest project valuation,
    //    split the same way as on the "Value of your share" page.
    db.execute(sql`
      SELECT cc.id AS commitment_id,
             cc.status,
             nav.quarter_end_date AS nav_date,
             round(nav.nav_total_minor::numeric * cc.committed_amount_usd_minor / nullif(pt.total, 0)) AS nav_share
        FROM capital_commitments cc
        LEFT JOIN LATERAL (
          SELECT sum(o.committed_amount_usd_minor) AS total
            FROM capital_commitments o
           WHERE o.project_id = cc.project_id AND o.status = 'active'
        ) pt ON cc.status = 'active'
        LEFT JOIN LATERAL (
          SELECT ns.quarter_end_date, ns.nav_total_minor
            FROM investor_nav_snapshots ns
           WHERE ns.project_id = cc.project_id
           ORDER BY ns.quarter_end_date DESC
           LIMIT 1
        ) nav ON cc.status = 'active'
       WHERE cc.investor_id = ${session.investorId}
         ${only}
    `),
  ]);

  const flowsOf = new Map<string, DatedCashflowMinor[]>();
  const capitalReturnedOf = new Map<string, bigint>();
  const add = (r: Record<string, unknown>, kind: DatedCashflowMinor["kind"]) => {
    const cents = toBig(r.amount_minor);
    if (cents === 0n) return;
    const id = String(r.commitment_id);
    const flow: DatedCashflowMinor = {
      date: toIsoDate(r.flow_date),
      amountMinor: kind === "call" ? -cents : cents,
      kind,
    };
    flowsOf.set(id, [...(flowsOf.get(id) ?? []), flow]);
  };
  for (const r of callRows as Record<string, unknown>[]) add(r, "call");
  for (const r of distRows as Record<string, unknown>[]) {
    add(r, "distribution");
    const id = String(r.commitment_id);
    capitalReturnedOf.set(id, (capitalReturnedOf.get(id) ?? 0n) + toBig(r.capital_minor));
  }

  let residualNavMinor = 0n;
  let movedSinceValuationMinor = 0n;
  let valuedAt: string | null = null;
  let hasUnvalued = false;
  for (const r of positionRows as Record<string, unknown>[]) {
    const id = String(r.commitment_id);
    const navDate = r.nav_date == null ? null : toIsoDate(r.nav_date);
    const residual = commitmentResidual({
      status: String(r.status),
      navShareMinor: r.nav_share == null ? null : toBig(r.nav_share),
      navDate,
      cashflows: flowsOf.get(id) ?? [],
      capitalReturnedMinor: capitalReturnedOf.get(id) ?? 0n,
    });
    residualNavMinor += residual.valueMinor;
    movedSinceValuationMinor += residual.movedSinceMinor;
    if (residual.basis === "cost" && residual.valueMinor > 0n) hasUnvalued = true;
    if (residual.basis === "valuation" && navDate && (!valuedAt || navDate > valuedAt)) valuedAt = navDate;
  }

  const cashflows = [...flowsOf.values()].flat();
  const compute = (residual: bigint) =>
    computeLpFundAnalytics({
      cashflows,
      residualNavMinor: residual,
      navAt: computedAt.toISOString().slice(0, 10),
      targetIrr: input?.targetIrr,
    });

  return {
    analytics: compute(residualNavMinor),
    computedAt: computedAt.toISOString(),
    callCount: (callRows as unknown[]).length,
    distributionCount: (distRows as unknown[]).length,
    valuedAt,
    movedSinceValuationMinor,
    hasUnvalued,
    sensitivity: {
      up: compute((residualNavMinor * 125n) / 100n),
      down: compute((residualNavMinor * 75n) / 100n),
    },
  };
}
