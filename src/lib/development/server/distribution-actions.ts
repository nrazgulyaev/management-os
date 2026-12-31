import "server-only";

import { eq, sql, and, isNull } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import {
  distributionAllocations,
  distributions,
  investorWallets,
  walletTransactions,
} from "@/lib/db/schema/investor-capital";
import {
  DISTRIBUTION_TRIGGER_REASONS,
  DISTRIBUTION_TYPES,
} from "@/lib/development/constants/investor-constants";
import { assertMayApprove } from "./procurement/approval-gate";
import { userFacing } from "@/lib/errors/user-error-pure";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import {
  computeCapitalReturn,
  computeProfitDistribution,
  _internals,
} from "./distributions";

const declareSchema = z.object({
  projectId: z.string().uuid().nullable(),
  totalAmountUsdMinor: z.union([z.bigint(), z.string(), z.number()]),
  distributionType: z.enum(DISTRIBUTION_TYPES),
  triggerReason: z.enum(DISTRIBUTION_TRIGGER_REASONS),
  triggerCompanyBalanceUsdMinor: z
    .union([z.bigint(), z.string(), z.number()])
    .optional()
    .nullable(),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().optional().nullable(),
});

const toBig = (v: bigint | string | number): bigint =>
  typeof v === "bigint"
    ? v
    : BigInt(typeof v === "number" ? Math.trunc(v) : v);

/**
 * **`declareDistribution`** — atomic. Computes the per-commitment
 * allocation rows from the same algorithm as `previewDistribution` and
 * persists them in a single transaction with the parent `distributions`
 * row. Status starts at `'declared'`; no wallet balances move yet.
 *
 * Returns the new distribution_id and the computed allocations so the UI
 * can confirm before clicking "Execute".
 */
export async function declareDistribution(
  input: z.input<typeof declareSchema>,
): Promise<{
  distributionId: string;
  distributionNumber: number;
  allocationCount: number;
  totalAllocatedUsdMinor: string;
  unallocatedUsdMinor: string;
}> {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = declareSchema.parse(input);
  const total = toBig(parsed.totalAmountUsdMinor);
  if (total <= 0n) throw new Error("totalAmountUsdMinor must be > 0");

  const db = requireDb();
  await userFacing(() =>
    assertMayApprove(db, { organizationId, actorRoles: ctx.roles, type: "distribution", amountMinor: total, currency: "USD" }),
  );

  // Compute allocations OUTSIDE the transaction (pure read of a snapshot
  // that's stable on the order of ms — re-reading inside the tx would
  // require holding row locks which postgres-js doesn't expose cleanly).
  const snapshots = await _internals.loadCommitmentSnapshots(
    parsed.projectId,
    organizationId,
  );
  if (snapshots.length === 0) {
    throw new Error(
      "No active commitments found for this project — cannot allocate distribution",
    );
  }

  let capitalMap = new Map<string, bigint>();
  let profitMap = new Map<string, bigint>();
  if (parsed.distributionType === "capital_return") {
    capitalMap = computeCapitalReturn(snapshots, total);
  } else if (parsed.distributionType === "profit_distribution") {
    profitMap = computeProfitDistribution(snapshots, total);
  } else {
    capitalMap = computeCapitalReturn(snapshots, total);
    let allocated = 0n;
    for (const v of capitalMap.values()) allocated += v;
    if (allocated < total) {
      profitMap = computeProfitDistribution(snapshots, total - allocated);
    }
  }

  const allCommitmentIds = new Set<string>([
    ...capitalMap.keys(),
    ...profitMap.keys(),
  ]);
  if (allCommitmentIds.size === 0) {
    throw new Error(
      "Distribution would allocate $0 — check that commitments have outstanding capital (for capital_return) or are drawn (for profit_distribution)",
    );
  }

  const result = await db.transaction(async (tx) => {
    const [maxRow] = await tx
      .select({
        next: sql<number>`coalesce(max(distribution_number), 0)::int + 1`,
      })
      .from(distributions)
      .where(
        parsed.projectId
          ? eq(distributions.projectId, parsed.projectId)
          : and(isNull(distributions.projectId), eq(distributions.organizationId, organizationId)),
      );
    const distributionNumber = Number(maxRow?.next ?? 1);

    const [d] = await tx
      .insert(distributions)
      .values({
        organizationId,
        projectId: parsed.projectId,
        distributionNumber,
        distributionType: parsed.distributionType,
        totalAmountUsdMinor: total,
        triggerReason: parsed.triggerReason,
        triggerCompanyBalanceUsdMinor:
          parsed.triggerCompanyBalanceUsdMinor != null
            ? toBig(parsed.triggerCompanyBalanceUsdMinor)
            : null,
        effectiveDate: parsed.effectiveDate,
        notes: parsed.notes ?? null,
        status: "declared",
        declaredBy: ctx.appUser?.id ?? null,
      })
      .returning({ id: distributions.id });

    let totalAllocated = 0n;
    for (const s of snapshots) {
      if (!allCommitmentIds.has(s.commitmentId)) continue;
      const cap = capitalMap.get(s.commitmentId) ?? 0n;
      const profit = profitMap.get(s.commitmentId) ?? 0n;
      if (cap === 0n && profit === 0n) continue;
      await tx.insert(distributionAllocations).values({
        organizationId,
        distributionId: d.id,
        commitmentId: s.commitmentId,
        capitalReturnAmountUsdMinor: cap,
        profitAmountUsdMinor: profit,
        totalAmountUsdMinor: cap + profit,
        outstandingCapitalAtDeclareUsdMinor: s.outstandingCapitalUsdMinor,
        profitSharePercentUsed: s.profitSharePercent,
        status: "pending",
      });
      totalAllocated += cap + profit;
    }

    return {
      distributionId: d.id,
      distributionNumber,
      allocationCount: allCommitmentIds.size,
      totalAllocatedUsdMinor: totalAllocated.toString(),
      unallocatedUsdMinor: (total - totalAllocated).toString(),
    };
  });

  await recordAuditEvent({
    action: "distribution.declare",
    entityType: "distribution",
    entityId: result.distributionId,
    actorUserId: ctx.appUser?.id ?? null,
    organizationId,
    after: {
      projectId: parsed.projectId,
      distributionNumber: result.distributionNumber,
      distributionType: parsed.distributionType,
      totalAmountUsdMinor: total.toString(),
      triggerReason: parsed.triggerReason,
      effectiveDate: parsed.effectiveDate,
      allocationCount: result.allocationCount,
      totalAllocatedUsdMinor: result.totalAllocatedUsdMinor,
      status: "declared",
    },
  });

  return result;
}

/**
 * **`executeDistribution`** — atomic. Walks every pending allocation and
 * moves money into the corresponding wallet. For each allocation:
 *
 *   1. INSERT a `wallet_transactions` row of type 'capital_return' (if cap > 0)
 *      and/or 'profit_distribution' (if profit > 0) — separate rows so the
 *      ledger reads cleanly. Each row gets the allocation_id linked via
 *      `distribution_id`.
 *   2. UPDATE the wallet's `available_balance_usd_minor` (+= total),
 *      `total_returned_capital_usd_minor` (+= cap),
 *      `total_profit_distributed_usd_minor` (+= profit).
 *   3. UPDATE the allocation row with status='executed', executed_at,
 *      and the wallet_transaction_id of the LAST row (or capital row
 *      if both — convention: capital row is primary).
 *
 * Distribution itself transitions `declared → executing → completed`.
 * If any allocation fails, the whole tx rolls back.
 *
 * Cash-out to investors (i.e. moving money from a bank account) is NOT
 * part of this action — that's `withdrawFromWallet`. This action only
 * attributes funds to wallets.
 */
export async function executeDistribution(distributionId: string): Promise<{
  executedAllocations: number;
  totalExecutedUsdMinor: string;
}> {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();

  const result = await db.transaction(async (tx) => {
    // SECURITY (IDOR): scope the load by org so a foreign distribution id
    // returns no row and cannot be executed.
    const [d] = await tx
      .select()
      .from(distributions)
      .where(
        and(
          eq(distributions.id, distributionId),
          eq(distributions.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!d) throw new Error("Distribution not found");
    if (d.status !== "declared") {
      throw new Error(
        `Cannot execute distribution with status='${d.status}' (must be 'declared')`,
      );
    }

    // CONCURRENCY: the declared→executing flip IS the idempotency gate. Two
    // concurrent executors both read status='declared' (READ COMMITTED), but
    // only ONE row-update can satisfy the `status='declared'` predicate — the
    // loser updates 0 rows and aborts here, BEFORE crediting any wallet, so a
    // distribution executes (and credits) at most once.
    const claimed = await tx
      .update(distributions)
      .set({ status: "executing", updatedAt: new Date() })
      .where(
        and(
          eq(distributions.id, distributionId),
          eq(distributions.organizationId, organizationId),
          eq(distributions.status, "declared"),
        ),
      )
      .returning({ id: distributions.id });
    if (claimed.length !== 1) {
      throw new Error(
        "Distribution is already being executed or has been executed (concurrent execution rejected)",
      );
    }

    const allocs = await tx
      .select()
      .from(distributionAllocations)
      .where(
        and(
          eq(distributionAllocations.distributionId, distributionId),
          eq(distributionAllocations.status, "pending"),
        ),
      );

    let executed = 0;
    let totalExecuted = 0n;
    const occurredAt = new Date();

    for (const a of allocs) {
      const cap = BigInt(a.capitalReturnAmountUsdMinor);
      const profit = BigInt(a.profitAmountUsdMinor);
      const totalForCommitment = cap + profit;

      // PER-ALLOCATION IDEMPOTENCY: claim this allocation by flipping
      // pending→executed FIRST and asserting exactly one row matched. Combined
      // with the loader's `status='pending'` filter this means an allocation
      // can be credited at most once even if execution is somehow re-entered.
      const claimedAlloc = await tx
        .update(distributionAllocations)
        .set({
          status: "executed",
          executedAt: occurredAt,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(distributionAllocations.id, a.id),
            eq(distributionAllocations.status, "pending"),
          ),
        )
        .returning({ id: distributionAllocations.id });
      if (claimedAlloc.length !== 1) {
        // Another path already executed this allocation — skip (don't credit
        // twice). Should not happen given the distribution-level gate above.
        continue;
      }

      // CONCURRENCY: credit the wallet with SQL-side increments (not base+X
      // from a JS snapshot) so it composes under any concurrent wallet write.
      // RETURNING gives the authoritative post-balance for the ledger rows.
      const [creditedWallet] = await tx
        .update(investorWallets)
        .set({
          availableBalanceUsdMinor: sql`${investorWallets.availableBalanceUsdMinor} + ${totalForCommitment}`,
          totalReturnedCapitalUsdMinor: sql`${investorWallets.totalReturnedCapitalUsdMinor} + ${cap}`,
          totalProfitDistributedUsdMinor: sql`${investorWallets.totalProfitDistributedUsdMinor} + ${profit}`,
          lastActivityAt: occurredAt,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(investorWallets.commitmentId, a.commitmentId),
            eq(investorWallets.organizationId, organizationId),
            // MONEY GUARD: allocations are sized at DECLARE time; a second
            // declared capital return executed later could return more
            // capital than was ever drawn. Re-check against the live wallet
            // so cumulative returned capital never exceeds drawn capital.
            sql`${investorWallets.totalReturnedCapitalUsdMinor} + ${cap} <= ${investorWallets.totalDrawnUsdMinor}`,
          ),
        )
        .returning({
          id: investorWallets.id,
          availableBalanceUsdMinor: investorWallets.availableBalanceUsdMinor,
          holdBalanceUsdMinor: investorWallets.holdBalanceUsdMinor,
        });
      if (!creditedWallet) {
        const [w] = await tx
          .select({ id: investorWallets.id })
          .from(investorWallets)
          .where(
            and(
              eq(investorWallets.commitmentId, a.commitmentId),
              eq(investorWallets.organizationId, organizationId),
            ),
          )
          .limit(1);
        throw new Error(
          w
            ? `Capital return for commitment ${a.commitmentId} would exceed the capital drawn — re-declare the distribution against current balances`
            : `Wallet missing for commitment ${a.commitmentId} — distribution aborted`,
        );
      }
      const walletId = creditedWallet.id;
      const newAvail = BigInt(creditedWallet.availableBalanceUsdMinor);
      const newHold = BigInt(creditedWallet.holdBalanceUsdMinor);

      // Ledger rows (balance_available_after reflects this leg's running total
      // up to the final post-credit balance). The wallet UPDATE already
      // applied the full delta, so derive the intermediate running balance by
      // walking BACK from the authoritative post-balance.
      let primaryTxId: string | null = null;
      let runningAvail = newAvail - totalForCommitment;
      if (cap > 0n) {
        runningAvail += cap;
        const [txRow] = await tx
          .insert(walletTransactions)
          .values({
            organizationId,
            walletId,
            commitmentId: a.commitmentId,
            transactionType: "capital_return",
            amountUsdMinor: cap,
            balanceAvailableAfterUsdMinor: runningAvail,
            balanceHoldAfterUsdMinor: newHold,
            distributionId: d.id,
            description: `Capital return — distribution #${d.distributionNumber}`,
            occurredAt,
          })
          .returning({ id: walletTransactions.id });
        primaryTxId = txRow.id;
      }
      if (profit > 0n) {
        runningAvail += profit;
        const [txRow] = await tx
          .insert(walletTransactions)
          .values({
            organizationId,
            walletId,
            commitmentId: a.commitmentId,
            transactionType: "profit_distribution",
            amountUsdMinor: profit,
            balanceAvailableAfterUsdMinor: runningAvail,
            balanceHoldAfterUsdMinor: newHold,
            distributionId: d.id,
            description: `Profit distribution — distribution #${d.distributionNumber}`,
            occurredAt,
          })
          .returning({ id: walletTransactions.id });
        if (!primaryTxId) primaryTxId = txRow.id;
      }

      await tx
        .update(distributionAllocations)
        .set({
          walletTransactionId: primaryTxId,
          updatedAt: new Date(),
        })
        .where(eq(distributionAllocations.id, a.id));

      executed += 1;
      totalExecuted += totalForCommitment;
    }

    await tx
      .update(distributions)
      .set({
        status: "completed",
        completedAt: occurredAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(distributions.id, distributionId),
          eq(distributions.organizationId, organizationId),
        ),
      );

    return {
      executedAllocations: executed,
      totalExecutedUsdMinor: totalExecuted.toString(),
      distributionNumber: d.distributionNumber,
    };
  });

  await recordAuditEvent({
    action: "distribution.execute",
    entityType: "distribution",
    entityId: distributionId,
    actorUserId: ctx.appUser?.id ?? null,
    organizationId,
    before: { status: "declared" },
    after: {
      status: "completed",
      distributionNumber: result.distributionNumber,
      executedAllocations: result.executedAllocations,
      totalExecutedUsdMinor: result.totalExecutedUsdMinor,
    },
  });

  return {
    executedAllocations: result.executedAllocations,
    totalExecutedUsdMinor: result.totalExecutedUsdMinor,
  };
}

export async function cancelDistribution(
  distributionId: string,
  reason: string,
): Promise<void> {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  if (!reason || reason.trim().length < 3) {
    throw new Error("cancelDistribution: reason is required (min 3 chars)");
  }
  const db = requireDb();

  await db.transaction(async (tx) => {
    // SECURITY (IDOR): scope by org so a foreign distribution cannot be
    // cancelled.
    const [d] = await tx
      .select({ status: distributions.status })
      .from(distributions)
      .where(
        and(
          eq(distributions.id, distributionId),
          eq(distributions.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!d) throw new Error("Distribution not found");
    if (d.status !== "declared") {
      throw new Error(
        `Cannot cancel distribution with status='${d.status}' — only 'declared' distributions can be cancelled`,
      );
    }
    await tx
      .update(distributionAllocations)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(distributionAllocations.distributionId, distributionId),
          eq(distributionAllocations.organizationId, organizationId),
        ),
      );
    await tx
      .update(distributions)
      .set({
        status: "cancelled",
        notes: reason,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(distributions.id, distributionId),
          eq(distributions.organizationId, organizationId),
        ),
      );
  });

  await recordAuditEvent({
    action: "distribution.cancel",
    entityType: "distribution",
    entityId: distributionId,
    actorUserId: ctx.appUser?.id ?? null,
    organizationId,
    before: { status: "declared" },
    after: { status: "cancelled", reason },
  });
}

// ---------------------------------------------------------------------------
// Stage 6.P7-CATCHUP — Edit a declared (not-yet-executed) distribution.
//
// Once executed, distributions are immutable (allocations have moved real
// wallet balances). Editing is therefore restricted to the `declared` state
// where allocations have only been computed, not credited.
// ---------------------------------------------------------------------------

const editDistributionSchema = z.object({
  id: z.string().uuid(),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional(),
  notes: z.string().max(2000).nullable().optional(),
  triggerReason: z.enum(DISTRIBUTION_TRIGGER_REASONS).optional(),
});

/**
 * Edit a declared distribution's metadata. Refuses edits to executed,
 * cancelled, or completed distributions.
 *
 * Note: changing `totalAmountUsdMinor` would require recomputing every
 * allocation row — that's a bigger redeclare flow, intentionally out of
 * scope. Operators wanting to change the amount should `cancelDistribution`
 * + `declareDistribution` again.
 */
export async function editDistribution(
  input: z.input<typeof editDistributionSchema>,
): Promise<void> {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = editDistributionSchema.parse(input);
  const db = requireDb();

  // SECURITY (IDOR): scope by org so a foreign distribution cannot be edited.
  const [existing] = await db
    .select({ status: distributions.status })
    .from(distributions)
    .where(
      and(
        eq(distributions.id, parsed.id),
        eq(distributions.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!existing) throw new Error("Distribution not found");
  if (existing.status !== "declared") {
    throw new Error(
      `Cannot edit distribution with status='${existing.status}' — only 'declared' distributions accept metadata edits`,
    );
  }

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (parsed.effectiveDate !== undefined)
    patch.effectiveDate = parsed.effectiveDate;
  if (parsed.notes !== undefined) patch.notes = parsed.notes;
  if (parsed.triggerReason !== undefined)
    patch.triggerReason = parsed.triggerReason;

  await db
    .update(distributions)
    .set(patch)
    .where(
      and(
        eq(distributions.id, parsed.id),
        eq(distributions.organizationId, organizationId),
      ),
    );

  await recordAuditEvent({
    action: "distribution.edit",
    entityType: "distribution",
    entityId: parsed.id,
    actorUserId: ctx.appUser?.id ?? null,
    organizationId,
    after: {
      effectiveDate: parsed.effectiveDate ?? null,
      notes: parsed.notes ?? null,
      triggerReason: parsed.triggerReason ?? null,
    },
  });
}
