import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import type { UnitSaleStatus } from "./sales-portfolio-math";
import { toPortfolioBucket } from "@/lib/development/sales/unit-availability-pure";
import { getUnitAvailability } from "@/lib/development/server/sales/unit-availability";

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

  // Unit states come from the single availability resolver (draft contracts and
  // expired reservations no longer count as reserved; units not for sale are
  // left out of the buckets). The project list keeps the non-archived filter.
  const liveProjects = new Set(
    rowsOf<{ id: string }>(
      await db.execute(sql`SELECT id::text AS id FROM projects WHERE organization_id = ${orgId} AND status <> 'archived'`),
    ).map((r) => r.id),
  );
  const unitRows = (await getUnitAvailability(orgId))
    .filter((u) => liveProjects.has(u.projectId))
    .map((u) => ({
      project_id: u.projectId,
      project_name: u.projectName,
      villa_id: u.villaId,
      unit_code: u.unitCode,
      bucket: toPortfolioBucket(u.state, u.contractStatus),
    }));

  const byProject = new Map<string, InventoryProject>();
  const totals = { ...EMPTY_SALES_PORTFOLIO.totals };
  for (const r of unitRows) {
    let proj = byProject.get(r.project_id);
    if (!proj) {
      if (byProject.size >= MAX_PROJECTS) continue;
      proj = { projectId: r.project_id, name: r.project_name, units: [] };
      byProject.set(r.project_id, proj);
    }
    const status = r.bucket;
    if (!status) continue; // not for sale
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
