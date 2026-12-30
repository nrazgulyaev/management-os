import "server-only";
import { and, asc, desc, eq, gte, lt, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { requireDb } from "@/lib/db/client";
import { expenseLines } from "@/lib/db/schema/finance";
import { expenseSheets } from "@/lib/db/schema/owner-taxes";
import { projects, villas } from "@/lib/db/schema/projects";
import { villaPools } from "@/lib/db/schema/villa-pools";
import { payrollRuns } from "@/lib/db/schema/payroll";
import type { ExpenseRow } from "./analysis-pure";
import { bearerOf } from "./expense-types";
import type { SheetSettings, SheetVilla } from "./sheet-pure";

/**
 * Posted expenses with a date in [from, to). expense_lines has no organization_id: a line
 * belongs to the company of its villa, its complex or its payroll run.
 */
export async function listExpenses(organizationId: string, from: string, to: string): Promise<ExpenseRow[]> {
  const villaProject = alias(projects, "villa_project");
  const rows = await requireDb()
    .select({
      id: expenseLines.id, date: expenseLines.expenseDate, type: expenseLines.expenseType, description: expenseLines.description,
      amountMinor: expenseLines.amountMinor, currency: expenseLines.currency, villaId: expenseLines.villaId, villaCode: villas.unitCode,
      poolName: villaPools.name,
      projectName: sql<string | null>`coalesce(${villaProject.name}, ${projects.name})`,
      costBearer: expenseLines.costBearer, ownerChargeable: expenseLines.ownerChargeable,
      sheet: expenseLines.importKey, payroll: expenseLines.payrollRunId,
    })
    .from(expenseLines)
    .leftJoin(villas, eq(villas.id, expenseLines.villaId))
    .leftJoin(villaProject, eq(villaProject.id, villas.projectId))
    .leftJoin(projects, eq(projects.id, expenseLines.projectId))
    .leftJoin(villaPools, eq(villaPools.id, expenseLines.villaPoolId))
    .leftJoin(payrollRuns, eq(payrollRuns.id, expenseLines.payrollRunId))
    .where(
      and(
        eq(expenseLines.status, "posted"),
        gte(expenseLines.expenseDate, from),
        lt(expenseLines.expenseDate, to),
        sql`coalesce(${villaProject.organizationId}, ${projects.organizationId}, ${payrollRuns.organizationId}) = ${organizationId}`,
      ),
    )
    .orderBy(desc(expenseLines.expenseDate), desc(expenseLines.createdAt));
  return rows.map(({ costBearer, ownerChargeable, sheet, payroll, ...r }) => ({
    ...r,
    amountMinor: BigInt(r.amountMinor),
    bearer: bearerOf(costBearer, ownerChargeable, r.poolName !== null),
    fromSheet: sheet !== null,
    fromPayroll: payroll !== null,
  }));
}

export async function sheetVillas(organizationId: string): Promise<SheetVilla[]> {
  return requireDb()
    .select({ id: villas.id, projectId: villas.projectId, code: villas.unitCode, name: villas.name })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(asc(villas.unitCode));
}

export async function sheetProjects(organizationId: string): Promise<{ id: string; name: string }[]> {
  return requireDb()
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), ne(projects.status, "archived")))
    .orderBy(asc(projects.name));
}

export interface SavedSheet {
  id: string;
  sheetId: string;
  gid: string;
  settings: SheetSettings;
  lastReadAt: Date;
  lines: number;
}

export async function savedSheets(organizationId: string): Promise<SavedSheet[]> {
  const rows = await requireDb()
    .select({
      id: expenseSheets.id, sheetId: expenseSheets.sheetId, gid: expenseSheets.gid, settings: expenseSheets.settings, lastReadAt: expenseSheets.lastReadAt,
      lines: sql<number>`(select count(*)::int from expense_lines e where e.expense_sheet_id = expense_sheets.id and e.status = 'posted')`,
    })
    .from(expenseSheets)
    .where(eq(expenseSheets.organizationId, organizationId))
    .orderBy(desc(expenseSheets.lastReadAt));
  return rows.map((r) => ({ ...r, settings: r.settings as SheetSettings }));
}
