import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { rowsOf } from "@/lib/db/client";
import { projects } from "@/lib/db/schema/projects";
import { devCostCategories, devFxSnapshots } from "@/lib/db/schema/dev-finance";
import {
  buildCostReport,
  heldOf,
  roundHalfUpDiv,
  toUsdMinor,
  type CostReportCategoryInput,
  type CostReportRow,
  type CostReportTotals,
} from "@/lib/development/construction-money/cost-control-pure";

/**
 * Project cost report (Procore/Rabbet style): per cost category — original
 * budget, approved change orders, revised budget, committed, invoiced /
 * incurred, paid, retention held, cost-to-complete, anticipated final cost,
 * variance. Every query filters by organization_id AND project_id; the
 * project id is verified against the org first.
 */

export const UNCATEGORISED_ID = "uncategorised";

export interface CostReportWarnings {
  /** Approved change orders with a cost that were never applied to the budget. */
  unappliedApprovedCos: number;
  unappliedApprovedUsdMinor: bigint;
  /** Invoices/COs skipped because no FX rate was on file (amounts NOT in the report). */
  missingFxItems: number;
  /** Pending COs with no cost category chosen (counted in the total only). */
  pendingCosWithoutCategory: number;
}

export interface ProjectCostReport {
  projectId: string;
  rows: CostReportRow[];
  totals: CostReportTotals;
  warnings: CostReportWarnings;
  /** Pending (requested / under review) COs not tied to a category, USD. */
  unallocatedPendingCoUsd: bigint;
  generatedAt: string;
}

type Executor = DB;

interface FxRow {
  date: string;
  rates: Record<string, string | null>;
}

function rateFor(snaps: FxRow[], currency: string, onDate: string): string | null {
  if (currency === "USD") return "1";
  for (const s of snaps) {
    if (s.date <= onDate) return s.rates[currency] ?? null;
  }
  return null;
}

const big = (v: unknown): bigint => BigInt(String(v ?? "0"));

export async function getProjectCostReport(
  db: Executor,
  organizationId: string,
  projectId: string,
): Promise<ProjectCostReport | null> {
  const [proj] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .limit(1);
  if (!proj) return null;

  const today = new Date().toISOString().slice(0, 10);

  const [cats, snapRows, budgetRows, commitRows, invRows, directRows, paidRows, coRows, overrideRows, unappliedRows] =
    await Promise.all([
      db
        .select({ id: devCostCategories.id, code: devCostCategories.categoryCode, name: devCostCategories.displayName })
        .from(devCostCategories)
        .where(eq(devCostCategories.organizationId, organizationId)),
      db.select().from(devFxSnapshots).orderBy(desc(devFxSnapshots.snapshotDate)),
      db.execute(sql`
        SELECT category_id::text AS category_id, source, sum(budgeted_amount_usd_minor)::text AS amt
        FROM dev_budget_lines
        WHERE organization_id = ${organizationId} AND project_id = ${projectId} AND superseded_at IS NULL
        GROUP BY category_id, source`),
      db.execute(sql`
        SELECT id::text AS id, category_id::text AS category_id, status, amount_usd_minor::text AS usd
        FROM dev_commitments_ledger
        WHERE organization_id = ${organizationId} AND project_id = ${projectId} AND status <> 'cancelled'`),
      db.execute(sql`
        SELECT i.id::text AS id, i.currency, i.subtotal_minor::text AS subtotal, i.total_minor::text AS total,
               i.issue_date::text AS issue_date, i.retention_minor::text AS retention,
               i.retention_released_minor::text AS released,
               c.commitment_id::text AS claim_commitment_id, c.claim_amount_usd_minor::text AS claim_usd,
               c.claim_amount_minor::text AS claim_amount,
               po.commitment_ledger_id::text AS po_commitment_id,
               (SELECT l.cost_category_id::text FROM dev_invoice_lines l
                  WHERE l.invoice_id = i.id AND l.organization_id = i.organization_id
                  ORDER BY l.line_number LIMIT 1) AS line_category_id
        FROM dev_invoices i
        LEFT JOIN dev_subcontract_claims c ON c.invoice_id = i.id AND c.organization_id = i.organization_id
        LEFT JOIN material_purchase_orders po ON po.id = i.related_po_id AND po.organization_id = i.organization_id
        WHERE i.organization_id = ${organizationId} AND i.project_id = ${projectId}
          AND i.invoice_type = 'payable' AND i.status NOT IN ('draft','cancelled','voided')`),
      db.execute(sql`
        SELECT category_id::text AS category_id, related_commitment_id::text AS commitment_id,
               sum(amount_usd_minor)::text AS amt
        FROM dev_transactions
        WHERE organization_id = ${organizationId} AND project_id = ${projectId}
          AND direction = 'outflow' AND related_invoice_id IS NULL
        GROUP BY category_id, related_commitment_id`),
      db.execute(sql`
        SELECT category_id::text AS category_id, sum(amount_usd_minor)::text AS amt
        FROM dev_transactions
        WHERE organization_id = ${organizationId} AND project_id = ${projectId} AND direction = 'outflow'
        GROUP BY category_id`),
      db.execute(sql`
        SELECT budget_category_id::text AS category_id, cost_impact_minor::text AS impact, cost_impact_currency AS currency
        FROM change_orders
        WHERE organization_id = ${organizationId} AND project_id = ${projectId}
          AND status IN ('requested','under_review') AND cost_impact_minor <> 0`),
      db.execute(sql`
        SELECT o.category_id::text AS category_id, o.cost_to_complete_usd_minor::text AS amt, o.note,
               u.full_name AS set_by_name, o.updated_at::text AS set_at
        FROM dev_cost_forecast_overrides o
        LEFT JOIN app_users u ON u.id = o.set_by
        WHERE o.organization_id = ${organizationId} AND o.project_id = ${projectId}`),
      db.execute(sql`
        SELECT cost_impact_minor::text AS impact, cost_impact_currency AS currency
        FROM change_orders
        WHERE organization_id = ${organizationId} AND project_id = ${projectId}
          AND status IN ('approved','in_progress','completed') AND cost_impact_minor <> 0
          AND (budget_applied_at IS NULL OR budget_reversed_at IS NOT NULL)`),
    ]);

  const snaps: FxRow[] = snapRows.map((s) => ({
    date: s.snapshotDate,
    rates: { IDR: s.rateIdr, RUB: s.rateRub, EUR: s.rateEur, USDT: s.rateUsdt, CNY: s.rateCny },
  }));

  const acc = new Map<string, CostReportCategoryInput>();
  const bucket = (categoryId: string | null): CostReportCategoryInput => {
    const id = categoryId ?? UNCATEGORISED_ID;
    let b = acc.get(id);
    if (!b) {
      const c = cats.find((x) => x.id === id);
      b = {
        categoryId: id,
        categoryCode: c?.code ?? "~",
        categoryName: c?.name ?? (id === UNCATEGORISED_ID ? "Uncategorised spend" : "Unknown category"),
        originalBudgetUsd: 0n, approvedCoUsd: 0n, committedUsd: 0n, incurredUsd: 0n, unlinkedIncurredUsd: 0n,
        unclaimedOnCommitmentsUsd: 0n, paidUsd: 0n, retentionHeldUsd: 0n, pendingCoExposureUsd: 0n,
        overrideCostToCompleteUsd: null, overrideNote: null,
      };
      acc.set(id, b);
    }
    return b;
  };

  const warnings: CostReportWarnings = {
    unappliedApprovedCos: 0, unappliedApprovedUsdMinor: 0n, missingFxItems: 0, pendingCosWithoutCategory: 0,
  };

  for (const r of rowsOf<{ category_id: string; source: string; amt: string }>(budgetRows)) {
    const b = bucket(r.category_id);
    if (r.source === "change_order") b.approvedCoUsd += big(r.amt);
    else b.originalBudgetUsd += big(r.amt);
  }

  // Commitments: committed value per category; incurred-so-far per commitment filled below.
  const commitments = rowsOf<{ id: string; category_id: string; status: string; usd: string }>(commitRows);
  const incurredOnCommitment = new Map<string, bigint>();
  for (const c of commitments) {
    bucket(c.category_id).committedUsd += big(c.usd);
    incurredOnCommitment.set(c.id, 0n);
  }
  const commitmentCategory = new Map(commitments.map((c) => [c.id, c.category_id]));

  // Invoices (non-draft payables).
  for (const r of rowsOf<{
    id: string; currency: string; subtotal: string; total: string; issue_date: string; retention: string; released: string;
    claim_commitment_id: string | null; claim_usd: string | null; claim_amount: string | null;
    po_commitment_id: string | null; line_category_id: string | null;
  }>(invRows)) {
    let usd: bigint;
    let heldUsd: bigint;
    const held = heldOf(big(r.retention), big(r.released));
    if (r.claim_usd && r.claim_amount && big(r.claim_amount) > 0n) {
      usd = big(r.claim_usd);
      heldUsd = roundHalfUpDiv(held * usd, big(r.claim_amount));
    } else {
      const rate = rateFor(snaps, r.currency, r.issue_date);
      if (!rate) {
        warnings.missingFxItems += 1;
        continue;
      }
      usd = toUsdMinor(big(r.subtotal), r.currency, rate);
      heldUsd = toUsdMinor(held, r.currency, rate);
    }
    const commitmentId = r.claim_commitment_id ?? r.po_commitment_id;
    const linked = commitmentId && commitmentCategory.has(commitmentId) ? commitmentId : null;
    const categoryId = linked ? commitmentCategory.get(linked)! : r.line_category_id;
    const b = bucket(categoryId);
    b.incurredUsd += usd;
    b.retentionHeldUsd += heldUsd;
    if (linked) incurredOnCommitment.set(linked, (incurredOnCommitment.get(linked) ?? 0n) + usd);
    else b.unlinkedIncurredUsd += usd;
  }

  // Payments not tied to an invoice also count as incurred cost.
  for (const r of rowsOf<{ category_id: string | null; commitment_id: string | null; amt: string }>(directRows)) {
    const amt = big(r.amt);
    const linked = r.commitment_id && commitmentCategory.has(r.commitment_id) ? r.commitment_id : null;
    const b = bucket(linked ? commitmentCategory.get(linked)! : r.category_id);
    b.incurredUsd += amt;
    if (linked) incurredOnCommitment.set(linked, (incurredOnCommitment.get(linked) ?? 0n) + amt);
    else b.unlinkedIncurredUsd += amt;
  }

  for (const c of commitments) {
    if (c.status === "completed") continue; // closed: nothing further expected
    const left = big(c.usd) - (incurredOnCommitment.get(c.id) ?? 0n);
    if (left > 0n) bucket(c.category_id).unclaimedOnCommitmentsUsd += left;
  }

  for (const r of rowsOf<{ category_id: string | null; amt: string }>(paidRows)) {
    bucket(r.category_id).paidUsd += big(r.amt);
  }

  let unallocatedPending = 0n;
  for (const r of rowsOf<{ category_id: string | null; impact: string; currency: string | null }>(coRows)) {
    const cur = r.currency ?? "IDR";
    const rate = rateFor(snaps, cur, today);
    if (!rate) {
      warnings.missingFxItems += 1;
      continue;
    }
    const usd = toUsdMinor(big(r.impact), cur, rate);
    if (r.category_id) bucket(r.category_id).pendingCoExposureUsd += usd;
    else {
      unallocatedPending += usd;
      warnings.pendingCosWithoutCategory += 1;
    }
  }

  for (const r of rowsOf<{ category_id: string; amt: string; note: string; set_by_name: string | null; set_at: string | null }>(overrideRows)) {
    const b = bucket(r.category_id);
    b.overrideCostToCompleteUsd = big(r.amt);
    b.overrideNote = r.note;
    b.overrideSetByName = r.set_by_name;
    b.overrideSetAt = r.set_at;
  }

  for (const r of rowsOf<{ impact: string; currency: string | null }>(unappliedRows)) {
    const cur = r.currency ?? "IDR";
    const rate = rateFor(snaps, cur, today);
    warnings.unappliedApprovedCos += 1;
    if (rate) warnings.unappliedApprovedUsdMinor += toUsdMinor(big(r.impact), cur, rate);
    else warnings.missingFxItems += 1;
  }

  const report = buildCostReport([...acc.values()]);
  return {
    projectId,
    rows: report.rows,
    totals: report.totals,
    warnings,
    unallocatedPendingCoUsd: unallocatedPending,
    generatedAt: new Date().toISOString(),
  };
}
