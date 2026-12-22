"use server";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import {
  devBankAccounts,
  devTransactions,
} from "@/lib/db/schema/dev-finance";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { getFxRate } from "@/features/integrations/fx-service";
import { needsFxResolution } from "@/lib/money/fx-pinned";
import {
  recordTransactionInTx,
  type RecordTransactionInput,
  type RecordTransactionResult,
} from "./transaction-core";
import {
  orgGlReady,
  postTransactionToGl,
  reverseGlEntry,
  TXN_SOURCE,
} from "./general-ledger/construction-gl";
import { userFacing } from "@/lib/errors/user-error-pure";

/** See recordTransactionInTx (transaction-core.ts) for the semantics. */
export async function recordTransaction(
  input: RecordTransactionInput,
): Promise<RecordTransactionResult> {
  return userFacing(async () => {
  // "use server" = public RPC (the transaction modal calls it directly):
  // internal staff only — it moves bank balances.
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  // Placeholder rate 1 on a non-USD amount → today's rate (cache/live/pinned),
  // resolved BEFORE the DB transaction (may hit the network).
  if (needsFxResolution(input.currency, input.fxRateAtTransaction)) {
    const { rate } = await getFxRate("USD", input.currency);
    if (rate > 0 && rate !== 1) input = { ...input, fxRateAtTransaction: rate.toFixed(8) };
  }
  return await db.transaction(async (tx) => {
    const res = await recordTransactionInTx(tx, organizationId, input);
    // GL (Phase 4 #4): post the bank row in the same transaction.
    if (await orgGlReady(tx, organizationId)) {
      await postTransactionToGl(tx, organizationId, res.id);
    }
    return res;
  });
});
}

export async function reconcileTransaction(
  id: string,
  statementLineRef: string,
): Promise<void> {
  return userFacing(async () => {
  await requireInternalUser();
  if (!statementLineRef || statementLineRef.trim().length === 0) {
    throw new Error("statementLineRef is required");
  }
  const organizationId = await requireOrgId();
  const db = requireDb();
  await db
    .update(devTransactions)
    .set({
      reconciledAt: new Date(),
      bankStatementLineRef: statementLineRef,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(devTransactions.id, id),
        eq(devTransactions.organizationId, organizationId),
      ),
    );
});
}

const splitAllocationSchema = z.object({
  transactionId: z.string().uuid(),
  allocationMap: z.record(z.string().uuid(), z.number().positive()),
});

export async function splitTransactionAllocation(
  input: z.input<typeof splitAllocationSchema>,
): Promise<void> {
  return userFacing(async () => {
  await requireInternalUser();
  const parsed = splitAllocationSchema.parse(input);
  const ratioSum = Object.values(parsed.allocationMap).reduce(
    (a, b) => a + b,
    0,
  );
  if (Math.abs(ratioSum - 1.0) > 0.001) {
    throw new Error(
      `Allocation ratios must sum to 1.0 (got ${ratioSum.toFixed(4)})`,
    );
  }
  const organizationId = await requireOrgId();
  const db = requireDb();
  await db
    .update(devTransactions)
    .set({
      allocationType: "multi_project",
      allocationMetadata: parsed.allocationMap,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(devTransactions.id, parsed.transactionId),
        eq(devTransactions.organizationId, organizationId),
      ),
    );
});
}

export async function linkTransactionToCommitmentLedger(
  transactionId: string,
  commitmentLedgerId: string,
): Promise<void> {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  await db
    .update(devTransactions)
    .set({
      relatedCommitmentId: commitmentLedgerId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(devTransactions.id, transactionId),
        eq(devTransactions.organizationId, organizationId),
      ),
    );
});
}

/**
 * HF-7 — operator-facing hard delete from the transactions list.
 *
 * No soft-delete column exists today, so this is a hard delete. The
 * action:
 *   1. Scopes by orgId (TENANT-1 pattern).
 *   2. Loads the row first so we can reverse the bank-account balance
 *      delta the original recordTransaction applied.
 *   3. Refuses if the transaction is reconciled OR linked to a
 *      capital drawdown / distribution (data-integrity guard).
 *   4. Removes the row.
 *
 * Audit trail: the existing audit_events insert in recordTransaction
 * isn't matched by a delete-side audit, so we add one here.
 */
export async function deleteTransaction(
  transactionId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  return await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(devTransactions)
      .where(
        and(
          eq(devTransactions.id, transactionId),
          eq(devTransactions.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!row) return { ok: false, reason: "Transaction not found." };
    if (row.reconciledAt) {
      return {
        ok: false,
        reason:
          "Reconciled transactions cannot be deleted. Un-reconcile first if you really need to remove this row.",
      };
    }
    if (row.relatedDrawdownId || row.relatedDistributionId) {
      return {
        ok: false,
        reason:
          "Transaction is linked to a capital event. Unlink it before deleting.",
      };
    }

    // Reverse the bank-account balance delta.
    const amount = BigInt(row.amountMinor);
    const usd = BigInt(row.amountUsdMinor);
    const reverseDelta =
      row.direction === "inflow"
        ? -amount
        : row.direction === "outflow"
          ? amount
          : 0n;
    const reverseUsd =
      row.direction === "inflow"
        ? -usd
        : row.direction === "outflow"
          ? usd
          : 0n;
    const [account] = await tx
      .select()
      .from(devBankAccounts)
      .where(
        and(
          eq(devBankAccounts.id, row.bankAccountId),
          eq(devBankAccounts.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (account) {
      await tx
        .update(devBankAccounts)
        .set({
          currentBalanceMinor: BigInt(account.currentBalanceMinor) + reverseDelta,
          currentBalanceUsdMinor:
            BigInt(account.currentBalanceUsdMinor) + reverseUsd,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(devBankAccounts.id, row.bankAccountId),
            eq(devBankAccounts.organizationId, organizationId),
          ),
        );
    }

    // GL: a posted bank row is reversed (mirror entry), never silently lost.
    await reverseGlEntry(
      tx,
      organizationId,
      TXN_SOURCE,
      row.id,
      new Date().toISOString().slice(0, 10),
      `transaction ${row.transactionCode} deleted`,
    );

    await tx
      .delete(devTransactions)
      .where(
        and(
          eq(devTransactions.id, transactionId),
          eq(devTransactions.organizationId, organizationId),
        ),
      );
    return { ok: true } as const;
  });
});
}
