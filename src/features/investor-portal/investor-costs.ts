import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";

/**
 * Investor portal — project costs (founder rule: an investor sees ALL costs of
 * the projects he has committed capital to, until completion).
 *
 * Scope: projects named on the investor's ACTIVE capital commitments AND
 * belonging to the investor's own organisation. Numbers are the same as the
 * internal Budget vs Actual (lib/development/server/budget.ts): budget = live
 * dev_budget_lines, committed = unpaid remainder of open POs, actual = project
 * outflows in dev_transactions. All in USD minor units.
 */

export interface InvestorCostCategoryRow {
  categoryCode: string;
  categoryName: string;
  budgetedUsdMinor: bigint;
  committedUsdMinor: bigint;
  actualUsdMinor: bigint;
}

export interface InvestorCostTxnRow {
  id: string;
  date: string;
  categoryName: string | null;
  counterparty: string | null;
  description: string;
  amountMinor: bigint;
  currency: string;
  amountUsdMinor: bigint;
}

export interface InvestorProjectCosts {
  projectId: string;
  projectName: string;
  categories: InvestorCostCategoryRow[];
  totals: { budgeted: bigint; committed: bigint; actual: bigint };
  transactions: InvestorCostTxnRow[];
  transactionsTruncated: boolean;
}

const TXN_LIMIT = 500;

export async function getInvestorProjectCosts(ctx: {
  investorId: string;
  organizationId: string;
}): Promise<InvestorProjectCosts[]> {
  const db = getDb();
  if (!db) return [];
  const orgId = ctx.organizationId;

  const projectRows = rowsOf<{ id: string; name: string }>(
    await db.execute(sql`
      SELECT p.id::text AS id, p.name
        FROM projects p
       WHERE p.organization_id = ${orgId}::uuid
         AND p.id IN (
           SELECT DISTINCT cc.project_id FROM capital_commitments cc
            WHERE cc.investor_id = ${ctx.investorId}::uuid
              AND cc.status = 'active'
              AND cc.project_id IS NOT NULL
         )
       ORDER BY p.name
    `),
  );

  const out: InvestorProjectCosts[] = [];
  for (const p of projectRows) {
    const cats = rowsOf<{
      category_code: string;
      display_name: string;
      budgeted: string;
      committed: string;
      actual: string;
    }>(
      await db.execute(sql`
        WITH cats AS (
          SELECT id, category_code, display_name FROM dev_cost_categories
           WHERE organization_id = ${orgId}::uuid
        ),
        bud AS (
          SELECT category_id, sum(budgeted_amount_usd_minor)::bigint AS budgeted
            FROM dev_budget_lines
           WHERE project_id = ${p.id}::uuid AND superseded_at IS NULL
           GROUP BY category_id
        ),
        com AS (
          SELECT cl.category_id,
                 coalesce(sum(greatest(cl.amount_usd_minor - coalesce(pd.paid, 0), 0)), 0)::bigint AS committed
            FROM dev_commitments_ledger cl
            LEFT JOIN (
              SELECT related_commitment_id, sum(amount_usd_minor) AS paid
                FROM dev_transactions
               WHERE direction = 'outflow' AND organization_id = ${orgId}::uuid
                 AND related_commitment_id IS NOT NULL
               GROUP BY related_commitment_id
            ) pd ON pd.related_commitment_id = cl.id
           WHERE cl.project_id = ${p.id}::uuid AND cl.organization_id = ${orgId}::uuid
             AND cl.status IN ('open','partially_paid')
           GROUP BY cl.category_id
        ),
        act AS (
          SELECT category_id,
                 coalesce(sum(amount_usd_minor) FILTER (WHERE direction = 'outflow'), 0)::bigint AS actual
            FROM dev_transactions
           WHERE project_id = ${p.id}::uuid AND organization_id = ${orgId}::uuid
           GROUP BY category_id
        ),
        keys AS (
          SELECT category_id FROM bud UNION SELECT category_id FROM com UNION SELECT category_id FROM act
        )
        SELECT coalesce(cats.category_code, 'UNCATEGORISED') AS category_code,
               coalesce(cats.display_name, 'Uncategorised')   AS display_name,
               coalesce(bud.budgeted, 0)::text  AS budgeted,
               coalesce(com.committed, 0)::text AS committed,
               coalesce(act.actual, 0)::text    AS actual
          FROM keys
          LEFT JOIN cats ON cats.id = keys.category_id
          LEFT JOIN bud ON bud.category_id IS NOT DISTINCT FROM keys.category_id
          LEFT JOIN com ON com.category_id IS NOT DISTINCT FROM keys.category_id
          LEFT JOIN act ON act.category_id IS NOT DISTINCT FROM keys.category_id
         WHERE coalesce(bud.budgeted, 0) > 0 OR coalesce(com.committed, 0) > 0 OR coalesce(act.actual, 0) > 0
         ORDER BY 1
      `),
    );
    const categories: InvestorCostCategoryRow[] = cats.map((c) => ({
      categoryCode: c.category_code,
      categoryName: c.display_name,
      budgetedUsdMinor: BigInt(c.budgeted),
      committedUsdMinor: BigInt(c.committed),
      actualUsdMinor: BigInt(c.actual),
    }));

    const txns = rowsOf<{
      id: string;
      transaction_date: string;
      category_name: string | null;
      counterparty_name: string | null;
      description: string;
      amount_minor: string;
      currency: string;
      amount_usd_minor: string;
    }>(
      await db.execute(sql`
        SELECT t.id::text, t.transaction_date::text, c.display_name AS category_name,
               t.counterparty_name, t.description, t.amount_minor::text, t.currency,
               t.amount_usd_minor::text
          FROM dev_transactions t
          LEFT JOIN dev_cost_categories c ON c.id = t.category_id AND c.organization_id = ${orgId}::uuid
         WHERE t.project_id = ${p.id}::uuid
           AND t.organization_id = ${orgId}::uuid
           AND t.direction = 'outflow'
         ORDER BY t.transaction_date DESC, t.created_at DESC
         LIMIT ${TXN_LIMIT + 1}
      `),
    );

    out.push({
      projectId: p.id,
      projectName: p.name.replace(/^\[DEMO\] /, ""),
      categories,
      totals: {
        budgeted: categories.reduce((a, c) => a + c.budgetedUsdMinor, 0n),
        committed: categories.reduce((a, c) => a + c.committedUsdMinor, 0n),
        actual: categories.reduce((a, c) => a + c.actualUsdMinor, 0n),
      },
      transactions: txns.slice(0, TXN_LIMIT).map((t) => ({
        id: t.id,
        date: t.transaction_date,
        categoryName: t.category_name,
        counterparty: t.counterparty_name,
        description: t.description,
        amountMinor: BigInt(t.amount_minor),
        currency: t.currency,
        amountUsdMinor: BigInt(t.amount_usd_minor),
      })),
      transactionsTruncated: txns.length > TXN_LIMIT,
    });
  }
  return out;
}
