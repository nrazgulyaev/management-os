import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { devCommitmentsLedger, devCostCategories } from "@/lib/db/schema/dev-finance";
import { getFXAtDate } from "@/lib/development/server/fx";
import {
  SUPPORTED_CURRENCIES,
  type SupportedCurrency,
} from "@/lib/development/constants/investor-constants";
import { guessBudgetCategory, type BudgetPosition } from "./po-money-pure";

/**
 * Phase 4 #4 — PO budget encumbrance. Awarding a quotation now reserves the
 * PO amount against a project budget category (a dev_commitments_ledger row
 * linked from material_purchase_orders.commitment_ledger_id). Paying the PO
 * books the actual against the same category + commitment; cancelling the
 * PO releases the reservation.
 */

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Executor = DB | Tx;

/** FX for an order date: USD = 1; otherwise the snapshot on/before the date. */
export async function resolveOrderFx(currency: string, date: string): Promise<number> {
  if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(currency)) {
    throw new Error(`Unsupported currency ${currency}`);
  }
  if (currency === "USD") return 1;
  const fx = await getFXAtDate(currency as SupportedCurrency, date);
  if (!fx || !(fx > 0)) {
    throw new Error(
      `No ${currency}→USD rate on or before ${date}. Record an FX snapshot (Finance → FX) before awarding.`,
    );
  }
  return fx;
}

export async function assertCategoryInOrg(
  db: Executor,
  organizationId: string,
  categoryId: string,
): Promise<{ id: string; displayName: string }> {
  const [c] = await db
    .select({ id: devCostCategories.id, displayName: devCostCategories.displayName })
    .from(devCostCategories)
    .where(
      and(
        eq(devCostCategories.id, categoryId),
        eq(devCostCategories.organizationId, organizationId),
        eq(devCostCategories.isActive, true),
      ),
    )
    .limit(1);
  if (!c) throw new Error("Budget category not found.");
  return c;
}

/**
 * Budget position per category for one project, in USD minor:
 *   budgeted  = current (non-superseded) budget lines
 *   committed = open / partially-paid commitments NET of what was already
 *               paid against them (paid part is in `actual`, never twice)
 *   actual    = outflows booked to the category
 */
export async function getCategoryBudgetPositions(
  db: Executor,
  organizationId: string,
  projectId: string,
  categoryIds: string[],
): Promise<Map<string, BudgetPosition>> {
  const out = new Map<string, BudgetPosition>();
  if (categoryIds.length === 0) return out;
  for (const id of categoryIds) {
    out.set(id, {
      budgetedUsdMinor: BigInt(0),
      committedRemainingUsdMinor: BigInt(0),
      actualUsdMinor: BigInt(0),
    });
  }
  const ids = sql.join(categoryIds.map((id) => sql`${id}::uuid`), sql`, `);
  const rows = (await db.execute(sql`
    SELECT c.id AS category_id,
      coalesce((SELECT sum(b.budgeted_amount_usd_minor) FROM dev_budget_lines b
        WHERE b.project_id = ${projectId}::uuid AND b.category_id = c.id
          AND b.organization_id = ${organizationId}::uuid
          AND b.superseded_at IS NULL), 0)::bigint AS budgeted,
      coalesce((SELECT sum(greatest(cl.amount_usd_minor - coalesce((
            SELECT sum(t.amount_usd_minor) FROM dev_transactions t
            WHERE t.related_commitment_id = cl.id AND t.direction = 'outflow'
              AND t.organization_id = ${organizationId}::uuid), 0), 0))
        FROM dev_commitments_ledger cl
        WHERE cl.project_id = ${projectId}::uuid AND cl.category_id = c.id
          AND cl.organization_id = ${organizationId}::uuid
          AND cl.status IN ('open','partially_paid')), 0)::bigint AS committed,
      coalesce((SELECT sum(t.amount_usd_minor) FROM dev_transactions t
        WHERE t.project_id = ${projectId}::uuid AND t.category_id = c.id
          AND t.organization_id = ${organizationId}::uuid
          AND t.direction = 'outflow'), 0)::bigint AS actual
    FROM dev_cost_categories c
    WHERE c.organization_id = ${organizationId}::uuid AND c.id IN (${ids})
  `)) as unknown as Record<string, unknown>[];
  for (const r of rows) {
    out.set(String(r.category_id), {
      budgetedUsdMinor: BigInt(String(r.budgeted ?? "0")),
      committedRemainingUsdMinor: BigInt(String(r.committed ?? "0")),
      actualUsdMinor: BigInt(String(r.actual ?? "0")),
    });
  }
  return out;
}

/** Inserts the commitment for a freshly created PO (inside its transaction). */
export async function encumberPurchaseOrder(
  tx: Tx,
  input: {
    organizationId: string;
    projectId: string;
    categoryId: string;
    poCode: string;
    currency: string;
    totalOriginalMinor: bigint;
    totalUsdMinor: bigint;
    fx: string;
    orderDate: string;
    expectedDate: string | null;
    description: string;
    actorUserId: string | null;
  },
): Promise<string> {
  const [row] = await tx
    .insert(devCommitmentsLedger)
    .values({
      organizationId: input.organizationId,
      projectId: input.projectId,
      categoryId: input.categoryId,
      commitmentCode: `CMT-${input.poCode}`,
      amountUsdMinor: input.totalUsdMinor,
      amountCurrency: input.currency,
      amountOriginalMinor: input.totalOriginalMinor,
      fxRateAtCommit: input.fx,
      description: input.description,
      committedDate: input.orderDate,
      expectedCompletionDate: input.expectedDate,
      status: "open",
      createdBy: input.actorUserId,
    })
    .returning({ id: devCommitmentsLedger.id });
  return row.id;
}

/** Releases the PO's reservation (PO cancelled). Paid commitments are kept. */
export async function releasePoCommitment(
  db: Executor,
  organizationId: string,
  commitmentId: string,
): Promise<void> {
  await db
    .update(devCommitmentsLedger)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(
      and(
        eq(devCommitmentsLedger.id, commitmentId),
        eq(devCommitmentsLedger.organizationId, organizationId),
        inArray(devCommitmentsLedger.status, ["open"]),
      ),
    );
}

/**
 * Single-quote award paths (RFQ cabinet, quotation detail) have no category
 * picker: reserve against the category matching the PR's material category
 * when exactly one matches; otherwise the PO is created un-encumbered.
 */
export async function guessCategoryForRequest(
  db: Executor,
  organizationId: string,
  materialCategory: string | null,
): Promise<string | null> {
  const cats = await db
    .select({
      id: devCostCategories.id,
      code: devCostCategories.categoryCode,
      name: devCostCategories.displayName,
    })
    .from(devCostCategories)
    .where(
      and(
        eq(devCostCategories.organizationId, organizationId),
        eq(devCostCategories.isActive, true),
        inArray(devCostCategories.categoryType, ["capex", "cogs", "opex"]),
      ),
    );
  return guessBudgetCategory(materialCategory, cats) || null;
}
