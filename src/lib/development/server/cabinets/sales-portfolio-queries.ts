import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import {
  deriveUnitSaleStatus,
  type UnitSaleStatus,
} from "./sales-portfolio-math";

/**
 * Dev OS redesign (2026-12) — portfolio-level sales picture for the Sales
 * cabinet hero: every unit's sale status per project, contracted value by
 * signing month, and invoice collections (due vs paid) by due month.
 *
 * TENANCY: every statement is scoped to the caller's organization
 * (projects.organization_id / contract_groups.organization_id) — the DB
 * role bypasses RLS, so the WHERE clauses are the boundary.
 */

export interface InventoryUnit {
  villaId: string;
  unitCode: string;
  status: UnitSaleStatus;
}
export interface InventoryProject {
  projectId: string;
  name: string;
  units: InventoryUnit[];
}
export interface MonthAmount {
  monthIso: string; // YYYY-MM
  amountUsdMinor: bigint;
}
export interface CollectionMonth {
  monthIso: string;
  dueUsdMinor: bigint;
  paidUsdMinor: bigint;
}
export interface SalesPortfolio {
  projects: InventoryProject[];
  contractedByMonth: MonthAmount[];
  collections: CollectionMonth[];
  totals: {
    contractedUsdMinor: bigint;
    collectedUsdMinor: bigint;
    overdueUsdMinor: bigint;
    unitsSold: number;
    unitsReserved: number;
    unitsAvailable: number;
  };
}

export const EMPTY_SALES_PORTFOLIO: SalesPortfolio = {
  projects: [],
  contractedByMonth: [],
  collections: [],
  totals: {
    contractedUsdMinor: 0n,
    collectedUsdMinor: 0n,
    overdueUsdMinor: 0n,
    unitsSold: 0,
    unitsReserved: 0,
    unitsAvailable: 0,
  },
};

const MAX_PROJECTS = 6;
const MAX_UNITS_PER_PROJECT = 48;

function big(v: string | null | undefined): bigint {
  if (!v) return 0n;
  try {
    return BigInt(v.split(".")[0]);
  } catch {
    return 0n;
  }
}

export async function loadSalesPortfolio(): Promise<SalesPortfolio> {
  const orgId = await requireOrgId();
  const db = getDb();
  if (!db) return EMPTY_SALES_PORTFOLIO;

  const unitRows = rowsOf<{
    project_id: string;
    project_name: string;
    villa_id: string;
    unit_code: string;
    signed: boolean;
    in_progress: boolean;
    reserved: boolean;
  }>(
    await db.execute(sql`
      SELECT
        p.id::text AS project_id,
        p.name AS project_name,
        v.id::text AS villa_id,
        COALESCE(NULLIF(v.unit_code, ''), v.name, v.slug) AS unit_code,
        EXISTS (
          SELECT 1 FROM contract_groups cg
          WHERE cg.villa_id = v.id
            AND cg.organization_id = ${orgId}
            AND cg.status IN ('fully_signed', 'in_payment', 'completed')
        ) AS signed,
        EXISTS (
          SELECT 1 FROM contract_groups cg
          WHERE cg.villa_id = v.id
            AND cg.organization_id = ${orgId}
            AND cg.status NOT IN ('fully_signed', 'in_payment', 'completed', 'cancelled')
        ) AS in_progress,
        EXISTS (
          SELECT 1 FROM reservations r
          WHERE r.villa_id = v.id
            AND r.project_id = p.id
            AND r.status IN ('pending_payment', 'active')
        ) AS reserved
      FROM projects p
      JOIN villas v ON v.project_id = p.id
      WHERE p.organization_id = ${orgId}
        AND p.status <> 'archived'
      ORDER BY p.name, v.unit_code NULLS LAST, v.name
    `),
  );

  const byProject = new Map<string, InventoryProject>();
  const totals = { ...EMPTY_SALES_PORTFOLIO.totals };
  for (const r of unitRows) {
    let proj = byProject.get(r.project_id);
    if (!proj) {
      if (byProject.size >= MAX_PROJECTS) continue;
      proj = { projectId: r.project_id, name: r.project_name, units: [] };
      byProject.set(r.project_id, proj);
    }
    const status = deriveUnitSaleStatus({
      signed: r.signed,
      contractInProgress: r.in_progress,
      reserved: r.reserved,
    });
    if (status === "sold") totals.unitsSold += 1;
    else if (status === "reserved") totals.unitsReserved += 1;
    else totals.unitsAvailable += 1;
    if (proj.units.length < MAX_UNITS_PER_PROJECT) {
      proj.units.push({ villaId: r.villa_id, unitCode: r.unit_code, status });
    }
  }

  const contractedRows = rowsOf<{ month: string; amount: string }>(
    await db.execute(sql`
      SELECT
        to_char(date_trunc('month', COALESCE(cg.fully_signed_at::timestamptz, cg.contract_date::timestamptz, cg.created_at::timestamptz)), 'YYYY-MM') AS month,
        COALESCE(SUM(cg.total_contract_value_usd_minor), 0)::text AS amount
      FROM contract_groups cg
      WHERE cg.organization_id = ${orgId}
        AND cg.status IN ('fully_signed', 'in_payment', 'completed')
        AND COALESCE(cg.fully_signed_at::timestamptz, cg.contract_date::timestamptz, cg.created_at::timestamptz)
            >= date_trunc('month', now()) - interval '11 months'
      GROUP BY 1
      ORDER BY 1
    `),
  );

  const collectionRows = rowsOf<{ month: string; due: string; paid: string }>(
    await db.execute(sql`
      SELECT
        to_char(date_trunc('month', i.due_date::timestamp), 'YYYY-MM') AS month,
        COALESCE(SUM(i.amount_usd_minor), 0)::text AS due,
        COALESCE(SUM(i.amount_usd_minor) FILTER (WHERE i.paid_at IS NOT NULL), 0)::text AS paid
      FROM invoices i
      JOIN contract_groups cg ON cg.id = i.contract_group_id
      WHERE cg.organization_id = ${orgId}
        AND i.status <> 'void'
        AND i.due_date IS NOT NULL
        AND i.due_date >= (date_trunc('month', now()) - interval '5 months')::date
        AND i.due_date < (date_trunc('month', now()) + interval '1 month')::date
      GROUP BY 1
      ORDER BY 1
    `),
  );

  const [totalRow] = rowsOf<{ contracted: string; collected: string; overdue: string }>(
    await db.execute(sql`
      SELECT
        (SELECT COALESCE(SUM(cg.total_contract_value_usd_minor), 0)::text
           FROM contract_groups cg
          WHERE cg.organization_id = ${orgId}
            AND cg.status IN ('fully_signed', 'in_payment', 'completed')) AS contracted,
        (SELECT COALESCE(SUM(i.amount_usd_minor), 0)::text
           FROM invoices i JOIN contract_groups cg ON cg.id = i.contract_group_id
          WHERE cg.organization_id = ${orgId}
            AND i.paid_at IS NOT NULL AND i.status <> 'void') AS collected,
        (SELECT COALESCE(SUM(i.amount_usd_minor), 0)::text
           FROM invoices i JOIN contract_groups cg ON cg.id = i.contract_group_id
          WHERE cg.organization_id = ${orgId}
            AND i.paid_at IS NULL
            AND i.status NOT IN ('void', 'paid')
            AND i.due_date < current_date) AS overdue
    `),
  );

  return {
    projects: [...byProject.values()],
    contractedByMonth: contractedRows.map((r) => ({
      monthIso: r.month,
      amountUsdMinor: big(r.amount),
    })),
    collections: collectionRows.map((r) => ({
      monthIso: r.month,
      dueUsdMinor: big(r.due),
      paidUsdMinor: big(r.paid),
    })),
    totals: {
      ...totals,
      contractedUsdMinor: big(totalRow?.contracted),
      collectedUsdMinor: big(totalRow?.collected),
      overdueUsdMinor: big(totalRow?.overdue),
    },
  };
}
