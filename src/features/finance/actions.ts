"use server";

import { dbErrorText, isUniqueViolation } from "@/lib/db/errors";
import { revalidatePath } from "next/cache";
import { ownerInOrg, payoutMethodInOrg } from "@/lib/tenancy/ownership";
import { redirect } from "next/navigation";
import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { villas, projects } from "@/lib/db/schema/projects";
import {
  expenseLines,
  feeLines,
  managementFeeRules,
  ownerStatements,
  payoutBatches,
  payoutLines,
  reserveMovements,
  revenueLines,
  statementPeriods,
  taxLines,
} from "@/lib/db/schema/finance";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { canManageEntity, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { bearerColumns } from "@/features/expenses/expense-types";
import { listPools } from "@/features/villa-pools/queries";
import { findLockingPeriod } from "./validation";
import { monthEnd } from "./month-pure";
import { anchorsInOrg } from "@/lib/tenancy/ownership";
import {
  feeLineSchema,
  expenseLineSchema,
  taxLineSchema,
  reserveMovementSchema,
  managementFeeRuleSchema,
  payoutBatchSchema,
  payoutLineSchema,
  revenueLineSchema,
  statementPeriodSchema,
  generateStatementSchema,
} from "./schema";
import { generateOwnerStatement } from "./statement-generator";
import {
  isOnBalance,
  lockOwner,
  postPayout,
  releaseRefusal,
  reserveRefusal,
  syncStatementToBalance,
} from "@/features/owner-balance/ledger";
import { owners } from "@/lib/db/schema/ownership";
import type { ActionResult } from "@/features/projects/actions";

const idSchema = z.string().uuid();
const nullable = (v: string | undefined) => (v && v !== "" ? v : null);

async function ensureFinanceWrite() {
  await requirePermission("finance.write");
}

type Database = NonNullable<ReturnType<typeof getDb>>;

/**
 * Why a ledger line or fee rule cannot be saved, or null. These rows carry no
 * organization_id: their tenant is the villa's / project's, so one of the two is
 * required and every referenced id must be the caller's.
 */
async function ledgerRefusal(
  db: Database,
  d: { villaId?: string; projectId?: string; bookingId?: string; ownerId?: string },
  date?: string,
): Promise<string | null> {
  if (!d.villaId && !d.projectId) return "Choose a villa or a complex.";
  const organizationId = await requireOrgId();
  if (!(await anchorsInOrg(db, d, organizationId))) return "This villa or complex is not in your company.";
  if (!(await ownerInOrg(db, d.ownerId, organizationId))) return "Owner not found.";
  const lock = date ? await findLockingPeriod(db, date, organizationId) : null;
  return lock ? `${lock.label} is closed. Choose a day in a month that is still open.` : null;
}

// -----------------------------------------------------------------------------
// State-machine guards (WRITE-FLOW-AUDIT). Keep illegal transitions out of
// the money-moving lifecycles. `null`-valued targets are terminal.
// -----------------------------------------------------------------------------
const STATEMENT_TRANSITIONS: Record<string, readonly string[]> = {
  draft: ["issued", "voided"],
  issued: ["approved", "voided"],
  approved: ["paid", "voided"],
  sent: ["paid", "voided"],
  paid: ["voided"],
  voided: [],
};

const PAYOUT_LINE_TRANSITIONS: Record<string, readonly string[]> = {
  pending: ["approved", "cancelled"],
  approved: ["paid", "failed", "cancelled"],
  // "Reopen" — a failed or cancelled line can be sent back to `pending` to
  // re-run the approve→paid lifecycle (e.g. after fixing the payout method).
  failed: ["approved", "cancelled", "pending"],
  paid: [],
  cancelled: ["pending"],
};

const PAYOUT_BATCH_TRANSITIONS: Record<string, readonly string[]> = {
  draft: ["approved", "cancelled"],
  approved: ["paid", "cancelled"],
  paid: [],
  cancelled: [],
};

function isAllowedTransition(
  table: Record<string, readonly string[]>,
  from: string,
  to: string,
): boolean {
  if (from === to) return true; // idempotent re-apply is a no-op, not an attack
  return (table[from] ?? []).includes(to);
}

// -----------------------------------------------------------------------------
// Revenue
// -----------------------------------------------------------------------------
export async function createRevenueLineAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensureFinanceWrite();
  const parsed = revenueLineSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const d = parsed.data;
  const refusal = await ledgerRefusal(db, d, d.serviceDate);
  if (refusal) return { ok: false, error: refusal };
  const me = await getCurrentAppUser();
  const [row] = await db
    .insert(revenueLines)
    .values({
      bookingId: nullable(d.bookingId),
      villaId: nullable(d.villaId),
      projectId: nullable(d.projectId),
      ownerId: nullable(d.ownerId),
      revenueType: d.revenueType,
      description: d.description,
      amountMinor: d.amountMinor,
      currency: d.currency,
      serviceDate: d.serviceDate,
      source: d.source,
      visibility: d.visibility,
      status: d.status,
      createdBy: me?.id ?? null,
    })
    .returning({ id: revenueLines.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "finance.revenue.create",
    entityType: "revenue_line",
    entityId: row.id,
    after: { ...d, amountMinor: d.amountMinor.toString() },
  });
  revalidatePath("/dashboard/finance");
  revalidatePath("/dashboard/finance/revenue");
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Fees
// -----------------------------------------------------------------------------
export async function createFeeLineAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensureFinanceWrite();
  const parsed = feeLineSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const d = parsed.data;
  const refusal = await ledgerRefusal(db, d, d.feeDate);
  if (refusal) return { ok: false, error: refusal };
  const me = await getCurrentAppUser();
  const [row] = await db
    .insert(feeLines)
    .values({
      bookingId: nullable(d.bookingId),
      villaId: nullable(d.villaId),
      projectId: nullable(d.projectId),
      feeType: d.feeType,
      description: d.description,
      amountMinor: d.amountMinor,
      currency: d.currency,
      feeDate: d.feeDate,
      source: d.source,
      status: d.status,
      createdBy: me?.id ?? null,
    })
    .returning({ id: feeLines.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "finance.fee.create",
    entityType: "fee_line",
    entityId: row.id,
    after: { ...d, amountMinor: d.amountMinor.toString() },
  });
  revalidatePath("/dashboard/finance");
  revalidatePath("/dashboard/finance/fees");
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Expenses
// -----------------------------------------------------------------------------
export async function createExpenseLineAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("finance.record_expense");
  const parsed = expenseLineSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const d = parsed.data;
  if (d.bearer === "owner" && !d.villaId) return { ok: false, error: "Pick the villa whose owner pays." };
  // A cost of a rental pool hangs on the pool; its complex is the pool's own.
  let shared: { villaId: null; projectId: string; villaPoolId?: string } | null = null;
  if (d.bearer === "pool") {
    const pool = d.poolId ? (await listPools(await requireOrgId())).find((p) => p.id === d.poolId) : null;
    if (!pool) return { ok: false, error: "Pick the rental pool that shares this cost." };
    shared = { villaId: null, projectId: pool.projectId, villaPoolId: pool.id };
  }
  const refusal = await ledgerRefusal(db, { ...d, ...(shared ? { villaId: "", projectId: shared.projectId } : {}) }, d.expenseDate);
  if (refusal) return { ok: false, error: refusal };
  // A cost of the whole complex is split between its villas, so it hangs on the complex alone.
  if (d.bearer === "shared") {
    const [villa] = d.villaId ? await db.select({ projectId: villas.projectId }).from(villas).where(eq(villas.id, d.villaId)).limit(1) : [];
    const projectId = villa?.projectId ?? nullable(d.projectId);
    if (!projectId) return { ok: false, error: "Pick the complex whose owners share this cost." };
    shared = { villaId: null, projectId };
  }
  const me = await getCurrentAppUser();
  const [row] = await db
    .insert(expenseLines)
    .values({
      villaId: nullable(d.villaId),
      projectId: nullable(d.projectId),
      bookingId: nullable(d.bookingId),
      expenseType: d.expenseType,
      description: d.description,
      amountMinor: d.amountMinor,
      currency: d.currency,
      expenseDate: d.expenseDate,
      capitalized: d.capitalized,
      ...(d.bearer ? bearerColumns(d.bearer) : { allocationScope: d.allocationScope, ownerChargeable: d.ownerChargeable }),
      ...shared,
      status: d.status,
      createdBy: me?.id ?? null,
    })
    .returning({ id: expenseLines.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "finance.expense.create",
    entityType: "expense_line",
    entityId: row.id,
    after: { ...d, amountMinor: d.amountMinor.toString() },
  });
  revalidatePath("/dashboard/finance");
  revalidatePath("/dashboard/finance/expenses");
  if (shared?.villaPoolId) {
    revalidatePath("/dashboard/finance/pools");
    redirect(`/dashboard/finance/pools?month=${d.expenseDate.slice(0, 7)}`);
  }
  redirect("/dashboard/finance/expenses");
}

// -----------------------------------------------------------------------------
// Taxes
// -----------------------------------------------------------------------------
export async function createTaxLineAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensureFinanceWrite();
  const parsed = taxLineSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const d = parsed.data;
  const refusal = await ledgerRefusal(db, d, d.taxDate);
  if (refusal) return { ok: false, error: refusal };
  const me = await getCurrentAppUser();
  const [row] = await db
    .insert(taxLines)
    .values({
      villaId: nullable(d.villaId),
      projectId: nullable(d.projectId),
      bookingId: nullable(d.bookingId),
      taxType: d.taxType,
      description: d.description,
      amountMinor: d.amountMinor,
      currency: d.currency,
      taxDate: d.taxDate,
      ownerVisible: d.ownerVisible,
      status: d.status,
      createdBy: me?.id ?? null,
    })
    .returning({ id: taxLines.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "finance.tax.create",
    entityType: "tax_line",
    entityId: row.id,
    after: { ...d, amountMinor: d.amountMinor.toString() },
  });
  revalidatePath("/dashboard/finance");
  revalidatePath("/dashboard/finance/taxes");
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Void a posted ledger line (revenue / fee / expense / tax / reserve).
//
// A posted money line flows into owner statements at period close, so a wrong
// amount / villa / date posting must be reversible. The schema status enum
// already has 'voided'; this is the only transition we expose (posted → voided,
// terminal). These line tables have NO organization_id — they org-scope via
// villa → project OR their own project_id (identical COALESCE pattern in the
// read services), so we re-prove the line belongs to the caller's org before
// touching it (no cross-tenant void IDOR). reserve_movements is read by the
// statement generator only when status='posted' (STATEMENT-SETTINGS ledger
// mode), so voiding it correctly drops the movement from future statements.
// -----------------------------------------------------------------------------
const VOID_TABLES = {
  revenue: { table: revenueLines, path: "revenue", entity: "revenue_line" },
  fee: { table: feeLines, path: "fees", entity: "fee_line" },
  expense: { table: expenseLines, path: "expenses", entity: "expense_line" },
  tax: { table: taxLines, path: "taxes", entity: "tax_line" },
  reserve: { table: reserveMovements, path: "reserves", entity: "reserve_movement" },
} as const;

type LedgerKind = keyof typeof VOID_TABLES;

export async function voidLedgerLineAction(input: {
  kind: LedgerKind;
  id: string;
}): Promise<ActionResult> {
  await ensureFinanceWrite();
  const entry = VOID_TABLES[input.kind];
  if (!entry) return { ok: false, error: "Unknown ledger kind." };
  const idParse = idSchema.safeParse(input.id);
  if (!idParse.success) return { ok: false, error: "Invalid line id." };
  const id = idParse.data;
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const table = entry.table;
  const villaProject = alias(projects, "vp_void");

  // Org-scoped existence check: the line resolves to this org via villa→project
  // OR its own project_id, mirroring the read services' COALESCE scoping.
  const [found] = await db
    .select({ id: table.id, status: table.status })
    .from(table)
    .leftJoin(villas, eq(villas.id, table.villaId))
    .leftJoin(villaProject, eq(villaProject.id, villas.projectId))
    .leftJoin(projects, eq(projects.id, table.projectId))
    .where(
      and(
        eq(table.id, id),
        sql`COALESCE(${villaProject.organizationId}, ${projects.organizationId}) = ${organizationId}`,
      ),
    )
    .limit(1);
  if (!found) return { ok: false, error: "Ledger line not found." };
  if (found.status !== "posted") {
    return {
      ok: false,
      error: `Only posted lines can be voided (this one is '${found.status}').`,
    };
  }

  await db
    .update(table)
    .set({ status: "voided", updatedAt: new Date() })
    .where(eq(table.id, id));

  const me = await getCurrentAppUser();
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: `finance.${input.kind}.void`,
    entityType: entry.entity,
    entityId: id,
    before: { status: "posted" },
    after: { status: "voided" },
  });
  revalidatePath("/dashboard/finance");
  revalidatePath(`/dashboard/finance/${entry.path}`);
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Reserves
// -----------------------------------------------------------------------------
export async function createReserveMovementAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensureFinanceWrite();
  const parsed = reserveMovementSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const d = parsed.data;
  const refusal = await ledgerRefusal(db, d, d.movementDate);
  if (refusal) return { ok: false, error: refusal };
  const me = await getCurrentAppUser();
  const [row] = await db
    .insert(reserveMovements)
    .values({
      villaId: nullable(d.villaId),
      projectId: nullable(d.projectId),
      ownerId: nullable(d.ownerId),
      reserveType: d.reserveType,
      movementType: d.movementType,
      description: d.description,
      amountMinor: d.amountMinor,
      currency: d.currency,
      movementDate: d.movementDate,
      status: d.status,
      createdBy: me?.id ?? null,
    })
    .returning({ id: reserveMovements.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "finance.reserve.create",
    entityType: "reserve_movement",
    entityId: row.id,
    after: { ...d, amountMinor: d.amountMinor.toString() },
  });
  revalidatePath("/dashboard/finance");
  revalidatePath("/dashboard/finance/reserves");
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Management fee rule
// -----------------------------------------------------------------------------
export async function createManagementFeeRuleAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensureFinanceWrite();
  const parsed = managementFeeRuleSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const d = parsed.data;
  // Neither villa nor project: a general rule for the whole company.
  const refusal = d.villaId || d.projectId ? await ledgerRefusal(db, d) : null;
  if (refusal) return { ok: false, error: refusal };
  const organizationId = await requireOrgId();
  if ((d.feeModel === "fixed_monthly" ? d.fixedAmountMinor : d.feePercent) === undefined) return { ok: false, error: "Write how much the fee is." };
  // Two fees for one place at one time: a statement would take either of them.
  const [taken] = await db
    .select({ name: managementFeeRules.ruleName })
    .from(managementFeeRules)
    .where(
      and(
        eq(managementFeeRules.organizationId, organizationId),
        eq(managementFeeRules.status, "active"),
        d.villaId ? eq(managementFeeRules.villaId, d.villaId) : isNull(managementFeeRules.villaId),
        d.projectId ? eq(managementFeeRules.projectId, d.projectId) : isNull(managementFeeRules.projectId),
        or(isNull(managementFeeRules.endsOn), gte(managementFeeRules.endsOn, d.startsOn)),
        d.endsOn ? lte(managementFeeRules.startsOn, d.endsOn) : undefined,
      ),
    )
    .limit(1);
  if (taken) return { ok: false, error: `"${taken.name}" already covers this place at that time. End it first.` };
  await db.insert(managementFeeRules).values({
    organizationId,
    projectId: nullable(d.projectId),
    villaId: nullable(d.villaId),
    ruleName: d.ruleName,
    feeModel: d.feeModel,
    feePercent: d.feePercent !== undefined ? String(d.feePercent) : null,
    fixedAmountMinor: d.fixedAmountMinor ?? null,
    currency: d.currency ?? null,
    startsOn: d.startsOn,
    endsOn: nullable(d.endsOn),
    status: d.status,
  });
  revalidatePath("/dashboard/finance");
  return { ok: true };
}

/** The last month a fee counts. Statements already made keep what they took. */
export async function endManagementFeeRuleAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  await ensureFinanceWrite();
  const parsed = z.object({ id: z.string().uuid(), month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/) }).safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Choose the last month." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const own = and(eq(managementFeeRules.id, parsed.data.id), eq(managementFeeRules.organizationId, await requireOrgId()));
  const [rule] = await db.select().from(managementFeeRules).where(own).limit(1);
  if (!rule) return { ok: false, error: "This fee is not in your list." };
  const endsOn = monthEnd(parsed.data.month);
  if (endsOn < rule.startsOn) return { ok: false, error: "The fee starts later than that month." };
  await db.update(managementFeeRules).set({ endsOn, updatedAt: new Date() }).where(own);
  await recordAuditEvent({
    actorUserId: (await getCurrentAppUser())?.id ?? null,
    action: "finance.fee_rule.end",
    entityType: "management_fee_rule",
    entityId: rule.id,
    before: { endsOn: rule.endsOn },
    after: { endsOn },
  });
  revalidatePath("/dashboard/finance/fee-rules");
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Statement periods
// -----------------------------------------------------------------------------
export async function createStatementPeriodAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensureFinanceWrite();
  const parsed = statementPeriodSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  try {
    const [row] = await db
      .insert(statementPeriods)
      .values({
        organizationId: await requireOrgId(),
        periodStart: parsed.data.periodStart,
        periodEnd: parsed.data.periodEnd,
        label: parsed.data.label,
        status: "open",
      })
      .returning({ id: statementPeriods.id });
    await recordAuditEvent({
      actorUserId: me?.id ?? null,
      action: "finance.period.create",
      entityType: "statement_period",
      entityId: row.id,
      after: parsed.data,
    });
  } catch (err) {
    const msg = dbErrorText(err);
    return { ok: false, error: isUniqueViolation(err) ? "This month is in the list already." : msg };
  }
  revalidatePath("/dashboard/finance/periods");
  return { ok: true };
}

/** Where a month can go next. A closed month is never opened again, a locked one never changes. */
const PERIOD_STEPS: Record<string, readonly string[]> = {
  open: ["closing", "closed"],
  closing: ["closed", "open"],
  closed: ["locked"],
  locked: [],
};

const statusUpdateSchema = z.object({
  id: z.string().uuid(),
  next: z.enum(["open", "closing", "closed", "locked"]),
});

export async function setPeriodStatusAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("finance.close_period");
  const parsed = statusUpdateSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Invalid status." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const own = and(eq(statementPeriods.id, parsed.data.id), eq(statementPeriods.organizationId, await requireOrgId()));
  const [before] = await db
    .select()
    .from(statementPeriods)
    .where(own)
    .limit(1);
  if (!before) return { ok: false, error: "This month is not in your list." };
  if (!PERIOD_STEPS[before.status]?.includes(parsed.data.next)) {
    return { ok: false, error: before.status === "locked" ? `${before.label} is locked for good.` : "Somebody changed this month a moment ago. Reload the page." };
  }
  const updates: Record<string, unknown> = { status: parsed.data.next };
  if (parsed.data.next === "closed") {
    updates.closedAt = new Date();
    updates.closedBy = me?.id ?? null;
  }
  if (parsed.data.next === "locked") {
    updates.lockedAt = new Date();
  }
  await db.update(statementPeriods).set(updates).where(own);
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: `finance.period.${parsed.data.next}`,
    entityType: "statement_period",
    entityId: parsed.data.id,
    before: { status: before.status },
    after: { status: parsed.data.next },
  });
  revalidatePath("/dashboard/finance/periods");
  revalidatePath(`/dashboard/finance/periods/${parsed.data.id}`);
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Statement generation / lifecycle
// -----------------------------------------------------------------------------
export async function generateOwnerStatementAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("finance.prepare_statement");
  const parsed = generateStatementSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const me = await getCurrentAppUser();
  // TENANCY (write-flow audit): stamp the caller's org so the lifecycle
  // actions (which org-filter their lookup) can find the new statement.
  // Without this the statement is born org-less and Issue/Approve/Mark-paid
  // all return "Statement not found".
  const organizationId = await requireOrgId();
  const result = await generateOwnerStatement({
    ownerId: parsed.data.ownerId,
    periodId: parsed.data.periodId,
    villaId: parsed.data.villaId === "" ? undefined : parsed.data.villaId,
    projectId: parsed.data.projectId === "" ? undefined : parsed.data.projectId,
    currency: parsed.data.currency,
    actorUserId: me?.id ?? null,
    organizationId,
    replaceVoided: true,
  });
  if (!result.ok) {
    const map: Record<string, string> = {
      db_missing: "Database is not configured.",
      period_not_found: "This month is not in the list any more.",
      owner_not_found: "This owner is not in the list any more.",
      no_active_shares: "This owner had no share in a villa that month.",
      no_shares_in_scope: "This owner has no share in the villa or complex you chose.",
      statement_issued_already_exists: "There is already a statement waiting for approval. Cancel it first, then make a new one.",
      statement_approved_already_exists: "There is already an approved statement. Cancel it first, then make a new one.",
      statement_sent_already_exists: "The owner already has a statement for this month. Cancel it first, then make a new one.",
      statement_paid_already_exists: "This month is already paid out to the owner. Cancel that statement first, then make a new one.",
    };
    return { ok: false, error: map[result.reason] ?? "The statement could not be made. Try again." };
  }
  revalidatePath("/dashboard/finance/statements");
  revalidatePath(`/dashboard/finance/statements/${result.statementId}`);
  return { ok: true, redirectTo: `/dashboard/finance/statements/${result.statementId}` };
}

const statementLifecycleSchema = z.object({
  id: z.string().uuid(),
  next: z.enum(["draft", "issued", "approved", "paid", "voided"]),
});

export async function setStatementStatusAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("finance.issue_statement");
  const parsed = statementLifecycleSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Invalid status." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  // WRITE-FLOW-AUDIT: org-scoped load kills the cross-tenant IDOR — a
  // foreign statement id will not be found and cannot be mutated.
  const organizationId = await requireOrgId();
  const [before] = await db
    .select()
    .from(ownerStatements)
    .where(
      and(
        eq(ownerStatements.id, parsed.data.id),
        eq(ownerStatements.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!before) return { ok: false, error: "Statement not found." };
  // State-machine guard: refuse illegal lifecycle jumps (e.g. paid → draft).
  if (!isAllowedTransition(STATEMENT_TRANSITIONS, before.status, parsed.data.next)) {
    return {
      ok: false,
      error: `Cannot move statement from "${before.status}" to "${parsed.data.next}".`,
    };
  }
  // The money of a sent statement is on the owner's balance and leaves it only as a
  // payout; marking the statement paid as well would pay it twice.
  if (parsed.data.next === "paid" && before.status !== "paid" && (await isOnBalance(db, before.id))) {
    return { ok: false, error: "This money is on the owner's balance. Pay it out in Owner payouts." };
  }
  const updates: Record<string, unknown> = { status: parsed.data.next };
  if (parsed.data.next === "issued") updates.issuedAt = new Date();
  if (parsed.data.next === "approved") updates.approvedAt = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(ownerStatements)
      .set(updates)
      .where(
        and(
          eq(ownerStatements.id, parsed.data.id),
          eq(ownerStatements.organizationId, organizationId),
        ),
      );
    // Voiding a sent statement takes its money back off the balance.
    await syncStatementToBalance(tx, before.id, { actorUserId: me?.id ?? null });
  });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: `owner_statement.${parsed.data.next}`,
    entityType: "owner_statement",
    entityId: parsed.data.id,
    before: { status: before.status },
    after: { status: parsed.data.next },
  });
  revalidatePath("/dashboard/finance/statements");
  revalidatePath(`/dashboard/finance/statements/${parsed.data.id}`);
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Payouts
// -----------------------------------------------------------------------------
export async function createPayoutBatchAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("finance.approve_payout");
  const parsed = payoutBatchSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  if (parsed.data.periodEnd < parsed.data.periodStart) return { ok: false, error: "The last day is before the first one." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  // WRITE-FLOW-AUDIT: stamp the caller's org so the batch is tenant-scoped.
  const organizationId = await requireOrgId();
  try {
    const [row] = await db
      .insert(payoutBatches)
      .values({
        batchCode: parsed.data.batchCode,
        periodStart: parsed.data.periodStart,
        periodEnd: parsed.data.periodEnd,
        currency: parsed.data.currency,
        status: "draft",
        createdBy: me?.id ?? null,
        organizationId,
      })
      .returning({ id: payoutBatches.id });
    await recordAuditEvent({
      actorUserId: me?.id ?? null,
      action: "finance.payout_batch.create",
      entityType: "payout_batch",
      entityId: row.id,
      after: parsed.data,
    });
  } catch (err) {
    const msg = dbErrorText(err);
    return { ok: false, error: isUniqueViolation(err) ? "There is already a batch with this name." : msg };
  }
  revalidatePath("/dashboard/finance/payouts");
  return { ok: true };
}

export async function createPayoutLineAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("finance.approve_payout");
  const parsed = payoutLineSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const d = parsed.data;
  // WRITE-FLOW-AUDIT: tenant scope for the new line + parent-chain
  // ownership checks so a foreign batch/statement id cannot be attached.
  const organizationId = await requireOrgId();
  const batchId = nullable(d.payoutBatchId);
  if (batchId) {
    const [batch] = await db
      .select({ id: payoutBatches.id, currency: payoutBatches.currency })
      .from(payoutBatches)
      .where(and(eq(payoutBatches.id, batchId), eq(payoutBatches.organizationId, organizationId)))
      .limit(1);
    if (!batch) return { ok: false, error: "Payout batch not found." };
    // MONEY-CORRECTNESS — a batch total is a single-currency sum; a line in a
    // different currency would silently corrupt the displayed batch total
    // (listPayoutBatches now also guards this). Reject the mismatch at write.
    if (d.currency !== batch.currency) {
      return {
        ok: false,
        error: `Line currency (${d.currency}) must match the batch currency (${batch.currency}).`,
      };
    }
  }
  // TENANCY — ownerId / payoutMethodId come from the form.
  if (!(await ownerInOrg(db, d.ownerId, organizationId))) {
    return { ok: false, error: "Owner not found." };
  }
  if (!(await payoutMethodInOrg(db, nullable(d.payoutMethodId), d.ownerId, organizationId))) {
    return { ok: false, error: "Payout method not found for this owner." };
  }
  // FC-OWNER-STATEMENTS §4.4 — payout is PAUSED while a statement is disputed.
  // A disputed statement can't have funds released until it is resolved/reissued.
  if (d.statementId) {
    const [linked] = await db
      .select({ ownerState: ownerStatements.ownerState })
      .from(ownerStatements)
      .where(
        and(
          eq(ownerStatements.id, d.statementId),
          eq(ownerStatements.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!linked) return { ok: false, error: "Statement not found." };
    if (linked.ownerState === "disputed") {
      return {
        ok: false,
        error: "Payout is paused: this statement is under dispute. Resolve the dispute first.",
      };
    }
  }
  // Never more than the owner's balance. The owner is locked, so a request sent from
  // the cabinet at the same moment cannot use the same money.
  const created = await db.transaction(async (tx): Promise<{ id: string } | { error: string }> => {
    await lockOwner(tx, d.ownerId);
    const refusal = await reserveRefusal(tx, organizationId, d.ownerId, d.amountMinor, d.currency);
    if (refusal) return { error: `${refusal} Money owed from before is added on the Owner balances page.` };
    const [row] = await tx
    .insert(payoutLines)
    .values({
      onBalance: true,
      payoutBatchId: batchId,
      ownerId: d.ownerId,
      payoutMethodId: nullable(d.payoutMethodId),
      statementId: nullable(d.statementId),
      amountMinor: d.amountMinor,
      currency: d.currency,
      scheduledFor: nullable(d.scheduledFor),
      reference: nullable(d.reference),
      organizationId,
    })
    .returning({ id: payoutLines.id });
    return row;
  });
  if ("error" in created) return { ok: false, error: created.error };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "finance.payout_line.create",
    entityType: "payout_line",
    entityId: created.id,
    after: { ...d, amountMinor: d.amountMinor.toString() },
  });
  revalidatePath("/dashboard/finance/payouts");
  revalidatePath("/dashboard/finance/balances");
  revalidatePath("/owner/balance");
  return { ok: true };
}

const idSetStatusSchema = z.object({
  id: z.string().uuid(),
  next: z.enum(["pending", "approved", "paid", "failed", "cancelled"]),
  /** Why the owner's request is declined. The owner sees it. */
  reason: z.string().trim().max(500).optional(),
});

export async function setPayoutLineStatusAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("finance.approve_payout");
  const parsed = idSetStatusSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Invalid status." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  // WRITE-FLOW-AUDIT: org-scoped load closes the cross-tenant IDOR — a
  // foreign payout-line id cannot be marked paid by another org.
  const organizationId = await requireOrgId();
  const [before] = await db
    .select()
    .from(payoutLines)
    .where(and(eq(payoutLines.id, parsed.data.id), eq(payoutLines.organizationId, organizationId)))
    .limit(1);
  if (!before) return { ok: false, error: "Payout line not found." };
  // State-machine guard: only pending → approved → paid (plus failed/cancelled).
  if (!isAllowedTransition(PAYOUT_LINE_TRANSITIONS, before.status, parsed.data.next)) {
    return {
      ok: false,
      error: `Cannot move payout line from "${before.status}" to "${parsed.data.next}".`,
    };
  }
  // FC-OWNER-STATEMENTS §4.4 — payout is PAUSED while a statement is disputed.
  // The create-time check (createPayoutLineAction) only covers lines created
  // AFTER a dispute; an owner can dispute a statement AFTER its payout line
  // already exists (owner-portal dispute-actions sets owner_state='disputed'
  // and does NOT cascade to existing lines). Re-check at the money-releasing
  // approved→paid transition so funds are never released on a disputed
  // statement. Re-read org-scoped so a foreign statement id cannot bypass.
  if (parsed.data.next === "paid" && before.statementId) {
    const [linked] = await db
      .select({ ownerState: ownerStatements.ownerState })
      .from(ownerStatements)
      .where(
        and(
          eq(ownerStatements.id, before.statementId),
          eq(ownerStatements.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (linked?.ownerState === "disputed") {
      return {
        ok: false,
        error: "Payout is paused: this statement is under dispute. Resolve the dispute first.",
      };
    }
  }
  const updates: Record<string, unknown> = { status: parsed.data.next };
  if (parsed.data.next === "paid") updates.paidAt = new Date();
  // Reopen (→ pending): defensively clear paidAt so a reopened line is never
  // left marked paid. We do NOT stamp approvedBy/approvedAt — a reopened line
  // must be re-approved explicitly before it can move to paid again.
  if (parsed.data.next === "pending") {
    updates.paidAt = null;
    updates.declineReason = null;
  }
  if (parsed.data.next === "cancelled" && before.requestedAt) {
    if (!parsed.data.reason) return { ok: false, error: "Tell the owner why the request is declined." };
    updates.declineReason = parsed.data.reason;
  }
  const refused = await db.transaction(async (tx): Promise<string | null> => {
    await lockOwner(tx, before.ownerId);
    if (before.onBalance && before.status !== parsed.data.next) {
      const { ownerId, amountMinor, currency } = before;
      let refusal: string | null = null;
      if (before.status === "cancelled") {
        refusal = await reserveRefusal(tx, organizationId, ownerId, amountMinor, currency);
      } else if (parsed.data.next === "approved") {
        const [other] = await tx
          .select({ total: sql<string>`coalesce(sum(${payoutLines.amountMinor}), 0)::text` })
          .from(payoutLines)
          .where(
            and(
              eq(payoutLines.organizationId, organizationId),
              eq(payoutLines.ownerId, ownerId),
              eq(payoutLines.currency, currency),
              eq(payoutLines.onBalance, true),
              eq(payoutLines.status, "approved"),
            ),
          );
        refusal = await releaseRefusal(tx, organizationId, ownerId, amountMinor, currency, BigInt(other?.total ?? "0"));
      } else if (parsed.data.next === "paid") {
        refusal = await releaseRefusal(tx, organizationId, ownerId, amountMinor, currency);
      }
      if (refusal) return refusal;
    }
    // Gated on the status read above: the owner may have called the request off meanwhile.
    const moved = await tx
      .update(payoutLines)
      .set(updates)
      .where(
        and(
          eq(payoutLines.id, parsed.data.id),
          eq(payoutLines.organizationId, organizationId),
          eq(payoutLines.status, before.status),
        ),
      )
      .returning({ id: payoutLines.id });
    if (moved.length === 0) return "This payout has just changed. Refresh the page.";
    if (parsed.data.next === "paid" && before.status !== "paid" && before.onBalance) {
      await postPayout(tx, before, me?.id ?? null);
    }
    return null;
  });
  if (refused) return { ok: false, error: refused };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: `finance.payout_line.${parsed.data.next}`,
    entityType: "payout_line",
    entityId: parsed.data.id,
    before: { status: before.status },
    after: { status: parsed.data.next },
  });
  revalidatePath("/dashboard/finance/payouts");
  revalidatePath("/dashboard/finance/balances");
  revalidatePath("/owner/balance");
  return { ok: true };
}

const batchSetStatusSchema = z.object({
  id: z.string().uuid(),
  next: z.enum(["draft", "approved", "paid", "cancelled"]),
});

export async function setPayoutBatchStatusAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("finance.approve_payout");
  const parsed = batchSetStatusSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Invalid status." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  // WRITE-FLOW-AUDIT: org-scoped load closes the cross-tenant IDOR — a
  // foreign payout-batch id cannot be approved/paid by another org.
  const organizationId = await requireOrgId();
  const next = parsed.data.next;
  // The batch mark-paid must stay coupled to its lines: a batch is only
  // truthfully "paid" once its money-bearing lines are paid. We do the gate +
  // line cascade in ONE transaction, locking the batch row FOR UPDATE so two
  // concurrent mark-paid calls can't both pass the state-machine guard.
  const txResult = await db.transaction(
    async (
      tx,
    ): Promise<
      { ok: true; beforeStatus: string } | { ok: false; error: string }
    > => {
      const [before] = await tx
        .select()
        .from(payoutBatches)
        .where(
          and(
            eq(payoutBatches.id, parsed.data.id),
            eq(payoutBatches.organizationId, organizationId),
          ),
        )
        .for("update")
        .limit(1);
      if (!before) return { ok: false, error: "Payout batch not found." };
      // State-machine guard: only draft → approved → paid (plus cancelled).
      // `paid` is terminal, so a re-run lands here and is rejected — the flip
      // is its own idempotency gate.
      if (!isAllowedTransition(PAYOUT_BATCH_TRANSITIONS, before.status, next)) {
        return {
          ok: false,
          error: `Cannot move payout batch from "${before.status}" to "${next}".`,
        };
      }

      if (next === "paid") {
        // Couple the batch to its lines. Load every line in this batch
        // (org-scoped so a foreign-org line sharing the batch id can't be
        // dragged in). A batch can only be paid when none of its lines still
        // need approval, and no payable line sits on a disputed statement.
        const lines = await tx
          .select({
            id: payoutLines.id,
            status: payoutLines.status,
            statementId: payoutLines.statementId,
            ownerId: payoutLines.ownerId,
            organizationId: payoutLines.organizationId,
            amountMinor: payoutLines.amountMinor,
            currency: payoutLines.currency,
            onBalance: payoutLines.onBalance,
          })
          .from(payoutLines)
          .where(
            and(
              eq(payoutLines.payoutBatchId, parsed.data.id),
              eq(payoutLines.organizationId, organizationId),
            ),
          )
          // Two batches with the same owners lock them in the same order.
          .orderBy(payoutLines.ownerId, payoutLines.id)
          .for("update");
        // Block while any line is still pending: those lines have not been
        // approved, so paying the batch would release un-approved money.
        const pendingCount = lines.filter((l) => l.status === "pending").length;
        if (pendingCount > 0) {
          return {
            ok: false,
            error: `Cannot mark batch paid: ${pendingCount} line(s) still need approval. Approve or cancel them first.`,
          };
        }
        // The lines we will release: anything still `approved`. (Already-paid
        // lines stay paid; failed/cancelled lines are intentionally skipped.)
        const toPay = lines.filter((l) => l.status === "approved");
        // FC-OWNER-STATEMENTS §4.4 — never release a payout whose statement is
        // under dispute. Mirror the line-level pause: if ANY approved line in
        // the batch is on a disputed statement, block the whole batch so we
        // don't partially release disputed funds.
        const stmtIds = toPay
          .map((l) => l.statementId)
          .filter((s): s is string => Boolean(s));
        if (stmtIds.length > 0) {
          const disputed = await tx
            .select({ id: ownerStatements.id })
            .from(ownerStatements)
            .where(
              and(
                inArray(ownerStatements.id, stmtIds),
                eq(ownerStatements.organizationId, organizationId),
                eq(ownerStatements.ownerState, "disputed"),
              ),
            )
            .limit(1);
          if (disputed.length > 0) {
            return {
              ok: false,
              error:
                "Payout is paused: a statement in this batch is under dispute. Resolve the dispute first.",
            };
          }
        }
        // The balance may have fallen since approval: check every owner's total first.
        const fromBalance = toPay.filter((l) => l.onBalance);
        for (const ownerId of new Set(fromBalance.map((l) => l.ownerId))) await lockOwner(tx, ownerId);
        for (const key of new Set(fromBalance.map((l) => `${l.ownerId} ${l.currency}`))) {
          const mine = fromBalance.filter((l) => `${l.ownerId} ${l.currency}` === key);
          const total = mine.reduce((sum, l) => sum + l.amountMinor, 0n);
          const refusal = await releaseRefusal(tx, organizationId, mine[0].ownerId, total, mine[0].currency);
          if (refusal) {
            const [owner] = await tx.select({ name: owners.displayName }).from(owners).where(eq(owners.id, mine[0].ownerId));
            return { ok: false, error: `${owner?.name ?? "Owner"}: ${refusal}` };
          }
        }
        for (const l of fromBalance) await postPayout(tx, l, me?.id ?? null);
        // Cascade: flip the approved lines → paid in the SAME transaction so
        // batch.status === 'paid' truthfully reflects its lines. Re-runs are
        // safe: a second pass finds no `approved` lines (and the batch flip is
        // already gated by the state machine).
        if (toPay.length > 0) {
          await tx
            .update(payoutLines)
            .set({ status: "paid", paidAt: new Date() })
            .where(
              and(
                inArray(
                  payoutLines.id,
                  toPay.map((l) => l.id),
                ),
                eq(payoutLines.payoutBatchId, parsed.data.id),
                eq(payoutLines.organizationId, organizationId),
                eq(payoutLines.status, "approved"),
              ),
            );
        }
      }

      const updates: Record<string, unknown> = { status: next };
      if (next === "approved") {
        updates.approvedBy = me?.id ?? null;
        updates.approvedAt = new Date();
      }
      if (next === "paid") updates.paidAt = new Date();
      const flipped = await tx
        .update(payoutBatches)
        .set(updates)
        .where(
          and(
            eq(payoutBatches.id, parsed.data.id),
            eq(payoutBatches.organizationId, organizationId),
            // Gate the flip on the status we read under FOR UPDATE so a
            // concurrent transition can't be silently overwritten.
            eq(payoutBatches.status, before.status),
          ),
        )
        .returning({ id: payoutBatches.id });
      if (flipped.length !== 1) {
        return { ok: false, error: "Payout batch changed concurrently. Retry." };
      }
      return { ok: true, beforeStatus: before.status };
    },
  );

  if (!txResult.ok) return txResult;
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: `finance.payout_batch.${next}`,
    entityType: "payout_batch",
    entityId: parsed.data.id,
    before: { status: txResult.beforeStatus },
    after: { status: next },
  });
  revalidatePath("/dashboard/finance/payouts");
  revalidatePath("/dashboard/finance/balances");
  revalidatePath("/owner/balance");
  return { ok: true };
}

void idSchema;
void canManageEntity;
