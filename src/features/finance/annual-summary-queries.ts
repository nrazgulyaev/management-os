import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  ANNUAL_STATEMENT_STATUSES,
  buildAnnualSummary,
  type AnnualPayoutRow,
  type AnnualStatementRow,
  type AnnualSummary,
} from "./annual-summary-pure";

/**
 * Year-end owner summary reads. Every read is scoped to the organization
 * (statement.organization_id AND owner.organization_id) and to ONE owner; the
 * org comes from the caller's session (staff: requireOrgId; owner portal: the
 * owner's own org row) — never from client input.
 *
 * Source = stored owner_statements rows (approved/paid, not superseded) and the
 * payout_lines that settle them. Nothing is recomputed from bookings.
 */

interface StmtSql {
  id: string;
  owner_id: string;
  villa_id: string | null;
  villa_label: string | null;
  period_month: string;
  currency: string;
  status: string;
  owner_state: string;
  gross: string;
  fees: string;
  mgmt: string;
  expenses: string;
  taxes: string;
  reserves: string;
  net: string;
}

export interface OwnerAnnualSummary {
  ownerId: string;
  ownerName: string;
  summary: AnnualSummary;
}

/** Owner's org (for the owner portal, which has an owner id but no staff org session). */
export async function getOwnerOrgId(ownerId: string): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const rows = rowsOf<{ organization_id: string | null }>(
    await db.execute(sql`SELECT organization_id::text AS organization_id FROM owners WHERE id = ${ownerId}::uuid LIMIT 1`),
  );
  return rows[0]?.organization_id ?? null;
}

export async function getOwnerAnnualSummary(
  organizationId: string,
  ownerId: string,
  year: number,
): Promise<OwnerAnnualSummary | null> {
  const db = getDb();
  if (!db || !Number.isInteger(year) || year < 2000 || year > 2100) return null;
  const owner = rowsOf<{ display_name: string }>(
    await db.execute(sql`
      SELECT display_name FROM owners
       WHERE id = ${ownerId}::uuid AND organization_id = ${organizationId}::uuid LIMIT 1`),
  )[0];
  if (!owner) return null;

  const from = `${year}-01-01`;
  const to = `${year + 1}-01-01`;
  const statuses = sql.join(ANNUAL_STATEMENT_STATUSES.map((s) => sql`${s}`), sql`, `);
  const stmts = rowsOf<StmtSql>(
    await db.execute(sql`
      SELECT s.id::text AS id, s.owner_id::text AS owner_id, s.villa_id::text AS villa_id,
             coalesce(v.unit_code, v.name) AS villa_label,
             s.period_month::text AS period_month, s.currency, s.status, s.owner_state,
             s.gross_revenue_minor::text AS gross, s.total_fees_minor::text AS fees,
             s.management_fee_minor::text AS mgmt, s.total_expenses_minor::text AS expenses,
             s.total_taxes_minor::text AS taxes, s.total_reserves_minor::text AS reserves,
             s.net_payout_minor::text AS net
        FROM owner_statements s
        LEFT JOIN villas v ON v.id = s.villa_id
       WHERE s.organization_id = ${organizationId}::uuid
         AND s.owner_id = ${ownerId}::uuid
         AND s.period_month >= ${from}::date AND s.period_month < ${to}::date
         AND s.status IN (${statuses})
         AND s.owner_state <> 'superseded'`),
  );
  const ids = stmts.map((s) => s.id);
  const payouts: AnnualPayoutRow[] = ids.length
    ? rowsOf<{ statement_id: string; currency: string; status: string; amount: string }>(
        await db.execute(sql`
          SELECT pl.statement_id::text AS statement_id, pl.currency, pl.status, pl.amount_minor::text AS amount
            FROM payout_lines pl
           WHERE pl.organization_id = ${organizationId}::uuid
             AND pl.owner_id = ${ownerId}::uuid
             AND pl.statement_id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`),
      ).map((p) => ({
        statementId: p.statement_id,
        currency: p.currency,
        status: p.status,
        amountMinor: BigInt(p.amount),
      }))
    : [];

  const rows: AnnualStatementRow[] = stmts.map((s) => ({
    id: s.id,
    ownerId: s.owner_id,
    villaId: s.villa_id,
    villaLabel: s.villa_label,
    periodMonth: s.period_month,
    currency: s.currency,
    status: s.status,
    ownerState: s.owner_state,
    grossRevenueMinor: BigInt(s.gross),
    totalFeesMinor: BigInt(s.fees),
    managementFeeMinor: BigInt(s.mgmt),
    totalExpensesMinor: BigInt(s.expenses),
    totalTaxesMinor: BigInt(s.taxes),
    totalReservesMinor: BigInt(s.reserves),
    netPayoutMinor: BigInt(s.net),
  }));
  return { ownerId, ownerName: owner.display_name, summary: buildAnnualSummary(year, rows, payouts) };
}

/** Owners that have at least one counted statement in the year (mgmt picker). */
export async function listOwnersWithStatementsInYear(
  organizationId: string,
  year: number,
): Promise<{ ownerId: string; ownerName: string; statementCount: number }[]> {
  const db = getDb();
  if (!db || !Number.isInteger(year)) return [];
  const statuses = sql.join(ANNUAL_STATEMENT_STATUSES.map((s) => sql`${s}`), sql`, `);
  return rowsOf<{ owner_id: string; name: string; n: string }>(
    await db.execute(sql`
      SELECT o.id::text AS owner_id, o.display_name AS name, count(*)::text AS n
        FROM owner_statements s
        JOIN owners o ON o.id = s.owner_id AND o.organization_id = ${organizationId}::uuid
       WHERE s.organization_id = ${organizationId}::uuid
         AND s.period_month >= ${`${year}-01-01`}::date AND s.period_month < ${`${year + 1}-01-01`}::date
         AND s.status IN (${statuses}) AND s.owner_state <> 'superseded'
       GROUP BY o.id, o.display_name ORDER BY o.display_name LIMIT 500`),
  ).map((r) => ({ ownerId: r.owner_id, ownerName: r.name, statementCount: Number(r.n) }));
}
