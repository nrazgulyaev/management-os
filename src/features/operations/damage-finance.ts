import "server-only";

import { eq } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { damageReports, type DamageReport } from "@/lib/db/schema/operations";
import { expenseLines, revenueLines } from "@/lib/db/schema/finance";
import { bookingCharges } from "@/lib/db/schema/booking-detail";
import { villas } from "@/lib/db/schema/projects";
import { findLockingPeriod } from "@/features/finance/validation";
import { DAMAGE_REPORT_TRANSITIONS, canTransition } from "./scheduling";
import {
  DAMAGE_EXPENSE_TYPE,
  DAMAGE_FINANCE_SOURCE,
  DAMAGE_RECOVERY_REVENUE_TYPE,
  minorToMajorString,
  planDamagePosting,
  type DamagePostingPlan,
} from "./damage-finance-plan";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export interface DamagePostingResult {
  plan: DamagePostingPlan;
  expenseLineId: string | null;
  recoveryRevenueLineId: string | null;
  bookingChargeId: string | null;
}

/**
 * Executes planDamagePosting for a damage report whose status / cost has
 * just been written (pass the AFTER row). Must run inside the same
 * transaction as the status update so a failed posting rolls the
 * transition back — a report is never "charged" without its ledger rows.
 *
 * Caller has already verified the report belongs to `organizationId` and
 * that the posting date's statement period is open.
 */
export async function postDamageToFinance(
  tx: Tx,
  report: DamageReport,
  ctx: { organizationId: string; actorUserId: string | null; postingDate: string },
): Promise<DamagePostingResult> {
  const plan = planDamagePosting({
    status: report.status,
    actualCostMinor: report.actualCostMinor,
    ownerChargeable: report.ownerChargeable,
    bookingId: report.bookingId,
    expenseLineId: report.expenseLineId,
    recoveryRevenueLineId: report.recoveryRevenueLineId,
    bookingChargeId: report.bookingChargeId,
  });
  const out: DamagePostingResult = {
    plan,
    expenseLineId: report.expenseLineId,
    recoveryRevenueLineId: report.recoveryRevenueLineId,
    bookingChargeId: report.bookingChargeId,
  };
  if (plan.expense === "none" && plan.recovery === "none" && plan.folio === "none") {
    return out;
  }

  const cost = report.actualCostMinor as bigint;
  const currency = report.currency || "USD";
  let projectId: string | null = null;
  if (report.villaId) {
    const [v] = await tx
      .select({ projectId: villas.projectId })
      .from(villas)
      .where(eq(villas.id, report.villaId))
      .limit(1);
    projectId = v?.projectId ?? null;
  }

  if (plan.expense === "create") {
    const [row] = await tx
      .insert(expenseLines)
      .values({
        villaId: report.villaId,
        projectId,
        bookingId: report.bookingId,
        expenseType: DAMAGE_EXPENSE_TYPE,
        description: `Damage repair: ${report.title}`,
        amountMinor: cost,
        currency,
        expenseDate: ctx.postingDate,
        allocationScope: report.villaId ? "villa" : "company",
        costBearer: plan.costBearer,
        ownerChargeable: plan.costBearer === "owner",
        status: "posted",
        createdBy: ctx.actorUserId,
      })
      .returning({ id: expenseLines.id });
    out.expenseLineId = row.id;
  } else if (plan.expense === "update" && report.expenseLineId) {
    await tx
      .update(expenseLines)
      .set({
        amountMinor: cost,
        costBearer: plan.costBearer,
        ownerChargeable: plan.costBearer === "owner",
        updatedAt: new Date(),
      })
      .where(eq(expenseLines.id, report.expenseLineId));
  }

  if (plan.recovery === "create") {
    const [row] = await tx
      .insert(revenueLines)
      .values({
        bookingId: report.bookingId,
        villaId: report.villaId,
        projectId,
        revenueType: DAMAGE_RECOVERY_REVENUE_TYPE,
        description: `Damage recovery from guest: ${report.title}`,
        amountMinor: cost,
        currency,
        serviceDate: ctx.postingDate,
        source: DAMAGE_FINANCE_SOURCE,
        sourceReference: report.id,
        status: "posted",
        createdBy: ctx.actorUserId,
      })
      .returning({ id: revenueLines.id });
    out.recoveryRevenueLineId = row.id;
  } else if (plan.recovery === "update" && report.recoveryRevenueLineId) {
    await tx
      .update(revenueLines)
      .set({ amountMinor: cost, updatedAt: new Date() })
      .where(eq(revenueLines.id, report.recoveryRevenueLineId));
  }

  if (plan.folio === "create" && report.bookingId) {
    const [row] = await tx
      .insert(bookingCharges)
      .values({
        bookingId: report.bookingId,
        organizationId: ctx.organizationId,
        chargeType: "service",
        description: `Damage: ${report.title}`,
        amount: minorToMajorString(cost),
        currency,
        note: "Damage",
        occurredOn: ctx.postingDate,
      })
      .returning({ id: bookingCharges.id });
    out.bookingChargeId = row.id;
  } else if (plan.folio === "update" && report.bookingChargeId) {
    await tx
      .update(bookingCharges)
      .set({ amount: minorToMajorString(cost) })
      .where(eq(bookingCharges.id, report.bookingChargeId));
  }

  if (
    out.expenseLineId !== report.expenseLineId ||
    out.recoveryRevenueLineId !== report.recoveryRevenueLineId ||
    out.bookingChargeId !== report.bookingChargeId
  ) {
    await tx
      .update(damageReports)
      .set({
        expenseLineId: out.expenseLineId,
        recoveryRevenueLineId: out.recoveryRevenueLineId,
        bookingChargeId: out.bookingChargeId,
      })
      .where(eq(damageReports.id, report.id));
  }
  return out;
}

export type ResolveDamageOutcome =
  | { ok: false; error: string }
  | {
      ok: true;
      before: DamageReport;
      finalCost: bigint | null;
      posting: DamagePostingResult;
    };

/**
 * The session-free core of resolveDamageReportAction: transition + ledger
 * posting in ONE transaction under a row lock. Two concurrent clicks
 * serialise on the lock; the second sees the first's status and linked
 * ledger ids, so it can neither skip the transition table nor double-post.
 * Caller must already have checked permission and that the report belongs
 * to `organizationId`.
 */
export async function resolveDamageReportTx(
  db: DB,
  input: {
    id: string;
    status: string;
    actualCostMinor: bigint | undefined;
    organizationId: string;
    actorUserId: string | null;
    postingDate: string;
  },
): Promise<ResolveDamageOutcome> {
  // Refuse up front if the posting date's statement period is closed — the
  // DB trigger would reject the ledger insert anyway.
  const locked = await findLockingPeriod(db, input.postingDate, input.organizationId);
  return db.transaction(async (tx): Promise<ResolveDamageOutcome> => {
    const [before] = await tx
      .select()
      .from(damageReports)
      .where(eq(damageReports.id, input.id))
      .for("update")
      .limit(1);
    if (!before) return { ok: false, error: "Report not found." };
    if (before.status === "archived") {
      return { ok: false, error: "Cannot resolve an archived report." };
    }
    if (!canTransition(DAMAGE_REPORT_TRANSITIONS, before.status, input.status)) {
      return {
        ok: false,
        error: `Cannot move damage report from "${before.status}" to "${input.status}".`,
      };
    }
    // Only overwrite the recorded cost when the operator supplies one — a
    // status-only move keeps the prior actual cost intact.
    const finalCost =
      input.actualCostMinor !== undefined ? input.actualCostMinor : before.actualCostMinor;
    const [after] = await tx
      .update(damageReports)
      .set({
        status: input.status,
        actualCostMinor: finalCost,
        // "Mark charged" = the guest is billed for it.
        guestChargeable: input.status === "charged" ? true : before.guestChargeable,
        updatedAt: new Date(),
      })
      .where(eq(damageReports.id, input.id))
      .returning();
    const plan = planDamagePosting({
      status: after.status,
      actualCostMinor: after.actualCostMinor,
      ownerChargeable: after.ownerChargeable,
      bookingId: after.bookingId,
      expenseLineId: after.expenseLineId,
      recoveryRevenueLineId: after.recoveryRevenueLineId,
      bookingChargeId: after.bookingChargeId,
    });
    const postsMoney =
      plan.expense !== "none" || plan.recovery !== "none" || plan.folio !== "none";
    if (postsMoney && locked) {
      // Throw (not return) so the status update above rolls back too.
      throw new DamagePeriodLockedError(
        `Period locked: "${locked.label}" is ${locked.status}. Record the damage cost as a finance adjustment instead.`,
      );
    }
    const posting = await postDamageToFinance(tx, after, input);
    return { ok: true, before, finalCost, posting };
  }).catch((e: unknown) => {
    if (e instanceof DamagePeriodLockedError) return { ok: false as const, error: e.message };
    throw e;
  });
}

class DamagePeriodLockedError extends Error {}
