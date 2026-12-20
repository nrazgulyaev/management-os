import "server-only";

import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { changeOrders } from "@/lib/db/schema/project-memory";
import {
  devBudgetLines,
  devCommitmentsLedger,
  devCostCategories,
  devFxSnapshots,
} from "@/lib/db/schema/dev-finance";
import { devSubcontractClaims } from "@/lib/db/schema/construction-money";
import {
  applyCoImpact,
  minorToDecimal,
} from "@/lib/development/construction-money/cost-control-pure";

/**
 * Change orders -> revised budget (+ commitment value).
 *
 * Approving a change order writes ONE adjustment line into dev_budget_lines
 * (source = 'change_order', unique per change order) so every consumer that
 * sums the active budget lines (budget vs actual, PO encumbrance, investor
 * costs, cabinets) sees the revised budget with no code change. The user's
 * own "original" lines are untouched and keep their versioning.
 * If the CO is linked to a commitment, the commitment's value moves by the
 * same amount (kept visible in variations_*). Everything is one transaction,
 * guarded by a row lock on the CO and a unique index, so it applies once.
 */

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export class ChangeOrderBudgetError extends Error {}

const SUPPORTED_BUDGET_CURRENCIES = ["USD", "IDR", "RUB", "EUR", "USDT", "CNY"];

const RATE_COLUMN = {
  IDR: devFxSnapshots.rateIdr,
  RUB: devFxSnapshots.rateRub,
  EUR: devFxSnapshots.rateEur,
  USDT: devFxSnapshots.rateUsdt,
  CNY: devFxSnapshots.rateCny,
} as const;

/** Units of `currency` per 1 USD on/before `date` (null when unknown). */
export async function fxUnitsPerUsdAt(tx: Tx | DB, currency: string, date: string): Promise<string | null> {
  if (currency === "USD") return "1";
  const col = (RATE_COLUMN as Record<string, (typeof RATE_COLUMN)[keyof typeof RATE_COLUMN]>)[currency];
  if (!col) return null;
  const [r] = await tx
    .select({ rate: col })
    .from(devFxSnapshots)
    .where(lte(devFxSnapshots.snapshotDate, date))
    .orderBy(desc(devFxSnapshots.snapshotDate))
    .limit(1);
  return r?.rate ? String(r.rate) : null;
}

export type ApplyCoStatus =
  | "applied"
  | "already_applied"
  | "skipped_no_category"
  | "skipped_zero_impact";

export interface ApplyCoResult {
  status: ApplyCoStatus;
  budgetUsdMinor: bigint;
  commitmentDeltaMinor: bigint | null;
  budgetLineId: string | null;
}

export async function applyChangeOrderInTx(
  tx: Tx,
  organizationId: string,
  actorUserId: string | null,
  input: {
    changeOrderId: string;
    categoryId?: string | null;
    commitmentId?: string | null;
    /** true for the explicit "Apply to budget" action; false on approve (skips quietly without a category). */
    requireCategory: boolean;
  },
): Promise<ApplyCoResult> {
  const [co] = await tx
    .select()
    .from(changeOrders)
    .where(and(eq(changeOrders.id, input.changeOrderId), eq(changeOrders.organizationId, organizationId)))
    .for("update")
    .limit(1);
  if (!co) throw new ChangeOrderBudgetError("Change order not found.");
  if (!["approved", "in_progress", "completed"].includes(co.status)) {
    throw new ChangeOrderBudgetError("Only an approved change order can be applied to the budget.");
  }
  if (co.budgetAppliedAt && !co.budgetReversedAt) {
    return { status: "already_applied", budgetUsdMinor: co.budgetAppliedUsdMinor ?? 0n, commitmentDeltaMinor: co.budgetAppliedCommitmentMinor, budgetLineId: co.budgetLineId };
  }
  if (co.budgetReversedAt) {
    throw new ChangeOrderBudgetError("This change order was reversed (cancelled after approval) and cannot be applied again.");
  }

  const categoryId = input.categoryId ?? co.budgetCategoryId ?? null;
  const commitmentId = input.commitmentId ?? co.linkedCommitmentId ?? null;
  const impact = co.costImpactMinor;
  if (impact === 0n) {
    await tx
      .update(changeOrders)
      .set({ budgetAppliedAt: new Date(), budgetAppliedUsdMinor: 0n, budgetCategoryId: categoryId, linkedCommitmentId: commitmentId, updatedAt: new Date() })
      .where(and(eq(changeOrders.id, co.id), eq(changeOrders.organizationId, organizationId)));
    return { status: "skipped_zero_impact", budgetUsdMinor: 0n, commitmentDeltaMinor: null, budgetLineId: null };
  }
  if (!categoryId) {
    if (input.requireCategory) throw new ChangeOrderBudgetError("Choose the cost category this change order lands in.");
    return { status: "skipped_no_category", budgetUsdMinor: 0n, commitmentDeltaMinor: null, budgetLineId: null };
  }

  const [cat] = await tx
    .select({ id: devCostCategories.id })
    .from(devCostCategories)
    .where(and(eq(devCostCategories.id, categoryId), eq(devCostCategories.organizationId, organizationId)))
    .limit(1);
  if (!cat) throw new ChangeOrderBudgetError("Cost category not found.");

  const currency = co.costImpactCurrency ?? "IDR";
  if (!SUPPORTED_BUDGET_CURRENCIES.includes(currency)) {
    throw new ChangeOrderBudgetError(`Unsupported change-order currency ${currency}.`);
  }
  const today = new Date().toISOString().slice(0, 10);
  const rate = await fxUnitsPerUsdAt(tx, currency, today);
  if (!rate) {
    throw new ChangeOrderBudgetError(`No ${currency}->USD rate recorded. Record an FX snapshot first.`);
  }

  let commitment: typeof devCommitmentsLedger.$inferSelect | null = null;
  if (commitmentId) {
    const [c] = await tx
      .select()
      .from(devCommitmentsLedger)
      .where(and(eq(devCommitmentsLedger.id, commitmentId), eq(devCommitmentsLedger.organizationId, organizationId)))
      .for("update")
      .limit(1);
    if (!c) throw new ChangeOrderBudgetError("Commitment not found.");
    if (c.projectId !== co.projectId) throw new ChangeOrderBudgetError("The commitment belongs to a different project than the change order.");
    if (c.status === "cancelled") throw new ChangeOrderBudgetError("The commitment is cancelled.");
    commitment = c;
  }

  const applied = applyCoImpact({
    impactMinor: impact,
    impactCurrency: currency,
    impactUnitsPerUsd: rate,
    commitment: commitment ? { currency: commitment.amountCurrency, fxRateAtCommit: String(commitment.fxRateAtCommit) } : null,
  });

  if (commitment && applied.commitmentDeltaMinor !== null) {
    await assertCommitmentCoversClaims(tx, organizationId, commitment.id, commitment.amountOriginalMinor + applied.commitmentDeltaMinor, commitment.amountCurrency);
    await tx
      .update(devCommitmentsLedger)
      .set({
        amountOriginalMinor: sql`${devCommitmentsLedger.amountOriginalMinor} + ${applied.commitmentDeltaMinor}`,
        amountUsdMinor: sql`${devCommitmentsLedger.amountUsdMinor} + ${applied.usdMinor}`,
        variationsOriginalMinor: sql`${devCommitmentsLedger.variationsOriginalMinor} + ${applied.commitmentDeltaMinor}`,
        variationsUsdMinor: sql`${devCommitmentsLedger.variationsUsdMinor} + ${applied.usdMinor}`,
        updatedAt: new Date(),
      })
      .where(and(eq(devCommitmentsLedger.id, commitment.id), eq(devCommitmentsLedger.organizationId, organizationId)));
  }

  const [line] = await tx
    .insert(devBudgetLines)
    .values({
      organizationId,
      projectId: co.projectId,
      categoryId,
      unitId: null,
      budgetedAmountUsdMinor: applied.usdMinor,
      budgetedAtCurrency: currency,
      budgetedAmountOriginalMinor: impact,
      budgetedFxRate: currency === "USD" ? "1" : rate,
      budgetVersion: 1,
      effectiveFrom: today,
      source: "change_order",
      changeOrderId: co.id,
      notes: `Change order ${co.changeOrderCode}: ${co.title}`,
      createdBy: actorUserId,
    })
    .returning({ id: devBudgetLines.id });

  await tx
    .update(changeOrders)
    .set({
      budgetCategoryId: categoryId,
      linkedCommitmentId: commitmentId,
      budgetAppliedAt: new Date(),
      budgetAppliedUsdMinor: applied.usdMinor,
      budgetAppliedCommitmentMinor: applied.commitmentDeltaMinor,
      budgetLineId: line.id,
      updatedAt: new Date(),
    })
    .where(and(eq(changeOrders.id, co.id), eq(changeOrders.organizationId, organizationId)));

  return { status: "applied", budgetUsdMinor: applied.usdMinor, commitmentDeltaMinor: applied.commitmentDeltaMinor, budgetLineId: line.id };
}

/** Reverse an applied CO (approved CO later cancelled): supersede its line, roll the commitment back. */
export async function reverseChangeOrderInTx(
  tx: Tx,
  organizationId: string,
  changeOrderId: string,
): Promise<{ reversed: boolean }> {
  const [co] = await tx
    .select()
    .from(changeOrders)
    .where(and(eq(changeOrders.id, changeOrderId), eq(changeOrders.organizationId, organizationId)))
    .for("update")
    .limit(1);
  if (!co) throw new ChangeOrderBudgetError("Change order not found.");
  if (!co.budgetAppliedAt || co.budgetReversedAt) return { reversed: false };

  if (co.budgetLineId) {
    await tx
      .update(devBudgetLines)
      .set({ supersededAt: new Date(), updatedAt: new Date() })
      .where(and(eq(devBudgetLines.id, co.budgetLineId), eq(devBudgetLines.organizationId, organizationId)));
  }
  if (co.linkedCommitmentId && co.budgetAppliedCommitmentMinor !== null) {
    const [c] = await tx
      .select()
      .from(devCommitmentsLedger)
      .where(and(eq(devCommitmentsLedger.id, co.linkedCommitmentId), eq(devCommitmentsLedger.organizationId, organizationId)))
      .for("update")
      .limit(1);
    if (c) {
      await assertCommitmentCoversClaims(tx, organizationId, c.id, c.amountOriginalMinor - co.budgetAppliedCommitmentMinor, c.amountCurrency);
      await tx
        .update(devCommitmentsLedger)
        .set({
          amountOriginalMinor: sql`${devCommitmentsLedger.amountOriginalMinor} - ${co.budgetAppliedCommitmentMinor}`,
          amountUsdMinor: sql`${devCommitmentsLedger.amountUsdMinor} - ${co.budgetAppliedUsdMinor ?? 0n}`,
          variationsOriginalMinor: sql`${devCommitmentsLedger.variationsOriginalMinor} - ${co.budgetAppliedCommitmentMinor}`,
          variationsUsdMinor: sql`${devCommitmentsLedger.variationsUsdMinor} - ${co.budgetAppliedUsdMinor ?? 0n}`,
          updatedAt: new Date(),
        })
        .where(and(eq(devCommitmentsLedger.id, c.id), eq(devCommitmentsLedger.organizationId, organizationId)));
    }
  }
  await tx
    .update(changeOrders)
    .set({ budgetReversedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(changeOrders.id, co.id), eq(changeOrders.organizationId, organizationId)));
  return { reversed: true };
}

/** A commitment can never drop below what is already claimed against it. */
async function assertCommitmentCoversClaims(
  tx: Tx,
  organizationId: string,
  commitmentId: string,
  newValueMinor: bigint,
  currency: string,
): Promise<void> {
  const [r] = await tx
    .select({ s: sql<string>`coalesce(sum(${devSubcontractClaims.claimAmountMinor}), 0)::text` })
    .from(devSubcontractClaims)
    .where(
      and(
        eq(devSubcontractClaims.commitmentId, commitmentId),
        eq(devSubcontractClaims.organizationId, organizationId),
        inArray(devSubcontractClaims.status, ["draft", "submitted", "approved"]),
      ),
    );
  const claimed = BigInt(r?.s ?? "0");
  if (newValueMinor < claimed) {
    throw new ChangeOrderBudgetError(
      `The commitment would fall to ${minorToDecimal(newValueMinor, currency)} ${currency}, below the ${minorToDecimal(claimed, currency)} ${currency} already claimed against it.`,
    );
  }
}
