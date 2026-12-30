import "server-only";

import { orgOfPlace } from "@/lib/tenancy/row-owner";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { taskMaterialUsage, inventoryItems, inventoryCategories } from "@/lib/db/schema/inventory";
import { operationTasks } from "@/lib/db/schema/operations";
import { projects, villas } from "@/lib/db/schema/projects";
import { expenseLines } from "@/lib/db/schema/finance";
import { financeMaterialUsageLinks } from "@/lib/db/schema/integrations";
import { bearerColumns } from "@/features/expenses/expense-types";
import { baliDate } from "@/lib/stay-dates";
import { findLockingPeriod } from "./validation";
// Pure helpers (computeBridgeAmount, mapItemToExpenseType, BridgeStatus)
// live in `material-usage-bridge-pure.ts` so tests can import them without
// dragging in `server-only`. Re-export here for callers.
import {
  computeBridgeAmount,
  mapItemToExpenseType,
  type BridgeAttemptInput,
  type BridgeAmountResult,
  NO_PLACE,
  NO_PRICE,
  type BridgeStatus,
} from "./material-usage-bridge-pure";
export { computeBridgeAmount, mapItemToExpenseType };
export type { BridgeAttemptInput, BridgeAmountResult, BridgeStatus };

// -----------------------------------------------------------------------------
// Read paths
// -----------------------------------------------------------------------------

export interface UsedSupply {
  usageId: string;
  taskId: string;
  taskTitle: string;
  /** When the work was done, or when it was noted if it is still going on. */
  day: string;
  itemId: string;
  itemName: string;
  unit: string;
  quantity: number;
  amountMinor: bigint | null;
  currency: string | null;
  villaId: string | null;
  /** Null for something nobody can be charged for: a job without a villa and a complex. */
  place: string | null;
  status: BridgeStatus;
  reason: string | null;
}

/** What was taken from stock on jobs, newest first, with what became of it in the costs. */
export async function listUsedSupplies(limit = 300): Promise<UsedSupply[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const rows = await db
    .select({
      u: taskMaterialUsage,
      item: { name: inventoryItems.name, unit: inventoryItems.unit, cost: inventoryItems.unitCostMinor, currency: inventoryItems.currency },
      task: { title: operationTasks.title, completedAt: operationTasks.completedAt, villaId: operationTasks.villaId },
      villa: villas.unitCode,
      project: projects.name,
      cost: { amountMinor: expenseLines.amountMinor, currency: expenseLines.currency },
      reason: financeMaterialUsageLinks.reason,
    })
    .from(taskMaterialUsage)
    .innerJoin(operationTasks, eq(operationTasks.id, taskMaterialUsage.taskId))
    .innerJoin(inventoryItems, eq(inventoryItems.id, taskMaterialUsage.itemId))
    .leftJoin(villas, eq(villas.id, operationTasks.villaId))
    .leftJoin(projects, eq(projects.id, operationTasks.projectId))
    .leftJoin(expenseLines, eq(expenseLines.id, taskMaterialUsage.expenseLineId))
    .leftJoin(financeMaterialUsageLinks, eq(financeMaterialUsageLinks.taskMaterialUsageId, taskMaterialUsage.id))
    .where(eq(taskMaterialUsage.organizationId, organizationId))
    .orderBy(desc(sql`coalesce(${operationTasks.completedAt}, ${taskMaterialUsage.createdAt})`))
    .limit(limit);
  return rows.map(({ u, item, task, ...r }) => {
    const quantity = Number(u.quantity);
    const sum = computeBridgeAmount({ ownerChargeableUsage: true, ownerChargeableItem: true, unitCostMinor: u.unitCostMinor ?? item.cost ?? null, quantity, currency: u.currency ?? item.currency ?? null });
    return {
      usageId: u.id,
      taskId: u.taskId,
      taskTitle: task.title,
      day: baliDate(task.completedAt ?? u.createdAt),
      itemId: u.itemId,
      itemName: item.name,
      unit: item.unit,
      quantity,
      amountMinor: r.cost?.amountMinor ?? sum?.amountMinor ?? null,
      currency: r.cost?.currency ?? sum?.currency ?? null,
      villaId: task.villaId,
      place: r.villa ?? r.project,
      status: u.financeBridgeStatus as BridgeStatus,
      reason: r.reason,
    };
  });
}

export async function getBridgeStatusForUsage(usageId: string): Promise<BridgeStatus | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({ status: financeMaterialUsageLinks.status })
    .from(financeMaterialUsageLinks)
    .where(eq(financeMaterialUsageLinks.taskMaterialUsageId, usageId))
    .limit(1);
  return (row?.status as BridgeStatus | undefined) ?? null;
}

// -----------------------------------------------------------------------------
// Core bridge: turn one usage row into a posted expense_line.
// -----------------------------------------------------------------------------

export interface BridgeCreateResult {
  status: BridgeStatus;
  linkId?: string;
  expenseLineId?: string;
  reason?: string;
}

/**
 * Attempt to create an expense_line for a single task_material_usage row.
 * Idempotent — repeated calls for the same usage return the existing link.
 */
export async function createExpenseFromTaskMaterialUsage(
  usageId: string,
  actorUserId: string | null = null,
  // TENANCY (0153): when an org is supplied (tenant actions) the by-id usage
  // lookup is scoped to it — a cross-org usageId resolves to "not found" so a
  // tenant can never bridge another org's material into their expense_lines.
  // The platform-wide bridge cron passes NO org (org-agnostic sweep); the org
  // is then taken from the usage row itself. Either way the link insert is
  // STAMPED with an org (previously the links were born org-less).
  organizationId?: string,
  /** A person asks to try again: a missing price or a closed month may be put right by now. */
  again = false,
): Promise<BridgeCreateResult> {
  const db = getDb();
  if (!db) return { status: "failed", reason: "DB unavailable" };

  // Load the usage FIRST (org-scoped when an org is supplied) so a cross-org
  // usageId cannot even read another tenant's link status below.
  const [usage] = await db
    .select()
    .from(taskMaterialUsage)
    .where(
      organizationId
        ? and(
            eq(taskMaterialUsage.id, usageId),
            eq(taskMaterialUsage.organizationId, organizationId),
          )
        : eq(taskMaterialUsage.id, usageId),
    )
    .limit(1);
  if (!usage) return { status: "failed", reason: "usage row not found" };

  // Org to stamp on the link: the caller's org when supplied, else the usage
  // row's own org (cron sweep). Falls back to null only for legacy unbackfilled
  // rows.
  const linkOrgId = organizationId ?? usage.organizationId ?? null;

  // Already linked?
  const [existingLink] = await db
    .select()
    .from(financeMaterialUsageLinks)
    .where(eq(financeMaterialUsageLinks.taskMaterialUsageId, usageId))
    .limit(1);
  if (existingLink) {
    if (existingLink.status === "created" && existingLink.expenseLineId) {
      return {
        status: "created",
        linkId: existingLink.id,
        expenseLineId: existingLink.expenseLineId,
        reason: "already linked",
      };
    }
    if (!again && (existingLink.status === "skipped_locked_period" || existingLink.status === "skipped_not_chargeable" || existingLink.status === "failed")) {
      return {
        status: existingLink.status as BridgeStatus,
        linkId: existingLink.id,
        reason: existingLink.reason ?? undefined,
      };
    }
  }

  const [item] = await db
    .select()
    .from(inventoryItems)
    .where(eq(inventoryItems.id, usage.itemId))
    .limit(1);
  if (!item) return { status: "failed", reason: "item row not found" };

  const [category] = item.categoryId
    ? await db
        .select()
        .from(inventoryCategories)
        .where(eq(inventoryCategories.id, item.categoryId))
        .limit(1)
    : [undefined];

  const [task] = await db
    .select()
    .from(operationTasks)
    .where(eq(operationTasks.id, usage.taskId))
    .limit(1);
  if (!task) return { status: "failed", reason: "task row not found" };

  const ownerChargeable = usage.ownerChargeable && item.ownerChargeable;
  if (!ownerChargeable) {
    return upsertLink(usageId, {
      status: "skipped_not_chargeable",
      ownerChargeable: false,
      reason: "neither usage nor item flagged owner_chargeable",
      taskInfo: { villaId: task.villaId, projectId: task.projectId, bookingId: task.bookingId },
      movementId: usage.movementId,
      actorUserId,
      organizationId: linkOrgId,
    });
  }

  const quantityNum =
    typeof usage.quantity === "string" ? parseFloat(usage.quantity) : Number(usage.quantity);
  const amount = computeBridgeAmount({
    ownerChargeableUsage: usage.ownerChargeable,
    ownerChargeableItem: item.ownerChargeable,
    unitCostMinor: usage.unitCostMinor ?? item.unitCostMinor ?? null,
    quantity: quantityNum,
    currency: usage.currency ?? item.currency ?? null,
  });
  if (!amount) {
    return upsertLink(usageId, {
      status: "failed",
      ownerChargeable,
      reason: NO_PRICE,
      taskInfo: { villaId: task.villaId, projectId: task.projectId, bookingId: task.bookingId },
      movementId: usage.movementId,
      actorUserId,
      organizationId: linkOrgId,
    });
  }

  if (!task.villaId && !task.projectId) {
    return upsertLink(usageId, {
      status: "failed",
      ownerChargeable,
      reason: NO_PLACE,
      taskInfo: { villaId: null, projectId: null, bookingId: task.bookingId },
      movementId: usage.movementId,
      actorUserId,
      organizationId: linkOrgId,
    });
  }

  // Period-lock check: refuse to insert into a closed/locked period.
  const expenseDate = baliDate(task.completedAt ?? new Date());
  const lock = await findLockingPeriod(
    db,
    expenseDate,
    linkOrgId ?? orgOfPlace(task.villaId, task.projectId),
  );
  if (lock) {
    return upsertLink(usageId, {
      status: "skipped_locked_period",
      ownerChargeable,
      reason: `period "${lock.label}" is ${lock.status}`,
      taskInfo: { villaId: task.villaId, projectId: task.projectId, bookingId: task.bookingId },
      movementId: usage.movementId,
      actorUserId,
      organizationId: linkOrgId,
    });
  }

  const expenseType = mapItemToExpenseType(item.itemType, category?.key ?? null);
  // The owner reads this line in the statement.
  const description = `${item.name}, ${quantityNum} ${item.unit}`;

  const [expense] = await db
    .insert(expenseLines)
    .values({
      villaId: task.villaId,
      projectId: task.projectId,
      bookingId: task.bookingId,
      expenseType,
      description,
      amountMinor: amount.amountMinor,
      currency: amount.currency,
      expenseDate,
      // Common areas: every owner of the complex pays a part, through the service charge.
      ...bearerColumns(task.villaId ? "owner" : "shared"),
      capitalized: false,
      status: "posted",
      createdBy: actorUserId,
    })
    .returning({ id: expenseLines.id });

  const [link] = await db
    .insert(financeMaterialUsageLinks)
    .values({
      organizationId: linkOrgId,
      taskMaterialUsageId: usageId,
      inventoryMovementId: usage.movementId,
      expenseLineId: expense.id,
      bookingId: task.bookingId,
      villaId: task.villaId,
      projectId: task.projectId,
      ownerChargeable: true,
      status: "created",
      createdBy: actorUserId,
    })
    .onConflictDoUpdate({
      target: financeMaterialUsageLinks.taskMaterialUsageId,
      set: {
        expenseLineId: expense.id,
        status: "created",
        reason: null,
      },
    })
    .returning({ id: financeMaterialUsageLinks.id });

  // Denormalised pointers on the usage row.
  await db
    .update(taskMaterialUsage)
    .set({ financeBridgeStatus: "created", expenseLineId: expense.id })
    .where(eq(taskMaterialUsage.id, usageId));

  return { status: "created", linkId: link.id, expenseLineId: expense.id };
}

interface UpsertLinkArgs {
  status: BridgeStatus;
  ownerChargeable: boolean;
  reason: string | null;
  taskInfo: {
    villaId: string | null;
    projectId: string | null;
    bookingId: string | null;
  };
  movementId: string | null;
  actorUserId: string | null;
  /** Org to stamp on the link (caller's org or the usage row's own org). */
  organizationId: string | null;
}

async function upsertLink(usageId: string, args: UpsertLinkArgs): Promise<BridgeCreateResult> {
  const db = getDb();
  if (!db) return { status: "failed", reason: "DB unavailable" };
  const [link] = await db
    .insert(financeMaterialUsageLinks)
    .values({
      organizationId: args.organizationId,
      taskMaterialUsageId: usageId,
      inventoryMovementId: args.movementId,
      villaId: args.taskInfo.villaId,
      projectId: args.taskInfo.projectId,
      bookingId: args.taskInfo.bookingId,
      ownerChargeable: args.ownerChargeable,
      status: args.status,
      reason: args.reason,
      createdBy: args.actorUserId,
    })
    .onConflictDoUpdate({
      target: financeMaterialUsageLinks.taskMaterialUsageId,
      set: {
        status: args.status,
        reason: args.reason,
        ownerChargeable: args.ownerChargeable,
      },
    })
    .returning({ id: financeMaterialUsageLinks.id });
  await db
    .update(taskMaterialUsage)
    .set({ financeBridgeStatus: args.status })
    .where(eq(taskMaterialUsage.id, usageId));
  return { status: args.status, linkId: link.id, reason: args.reason ?? undefined };
}
