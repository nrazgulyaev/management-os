import "server-only";

// Capital-call receipt -> investor wallet credit (migration 0230).
//
// BEFORE this module, recordCapitalReceivedAction only stamped the allocation
// row and the call status: no wallet, no wallet ledger row, no drawdown, so the
// investor's capital account ("contributed") never reflected a received call.
// Server-only helper (NOT "use server"); the caller passes its transaction and
// has already (a) org-gated the allocation through its parent call and (b)
// locked the allocation row, which serialises double clicks.

import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import {
  capitalCommitments,
  capitalDrawdowns,
  investorWallets,
  investors,
  walletTransactions,
} from "@/lib/db/schema/investor-capital";
import { splitReceiptAcrossCommitments } from "@/lib/development/capital-call-split";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export interface CreditReceiptInput {
  organizationId: string;
  allocationId: string;
  callRef: string;
  projectId: string;
  investorId: string;
  receivedCents: bigint;
  receivedAt: Date;
  /** yyyy-mm-dd of the call due date (drawdown due_date). */
  dueDate: string;
  wireRef: string;
  actorUserId: string | null;
}

export interface CreditReceiptResult {
  /** True when this call already credited the same amount (no new credit made). */
  alreadyCredited: boolean;
  credits: Array<{ commitmentId: string; drawdownId: string; walletTransactionId: string; usdMinor: string }>;
}

export async function creditCapitalCallReceipt(tx: Tx, i: CreditReceiptInput): Promise<CreditReceiptResult> {
  // Exactly-once: what has this allocation already credited?
  const prior = await tx
    .select({
      id: capitalDrawdowns.id,
      commitmentId: capitalDrawdowns.commitmentId,
      usd: capitalDrawdowns.amountUsdMinor,
    })
    .from(capitalDrawdowns)
    .where(eq(capitalDrawdowns.capitalCallAllocationId, i.allocationId));
  if (prior.length > 0) {
    const sum = prior.reduce((n, p) => n + BigInt(p.usd), 0n);
    if (sum === i.receivedCents) return { alreadyCredited: true, credits: [] };
    throw new Error(
      `This receipt was already credited to the investor's wallet (${sum} cents). ` +
        "Credited receipts cannot be edited — use a wallet adjustment to correct them.",
    );
  }

  // The investor's active commitments on the call's project, org-verified
  // through the investor row (commitment.organization_id is legacy-nullable).
  const commits = await tx
    .select({ id: capitalCommitments.id, committed: capitalCommitments.committedAmountUsdMinor })
    .from(capitalCommitments)
    .innerJoin(investors, eq(investors.id, capitalCommitments.investorId))
    .where(
      and(
        eq(capitalCommitments.investorId, i.investorId),
        eq(capitalCommitments.projectId, i.projectId),
        eq(capitalCommitments.status, "active"),
        eq(investors.organizationId, i.organizationId),
        or(isNull(capitalCommitments.organizationId), eq(capitalCommitments.organizationId, i.organizationId)),
      ),
    );
  if (commits.length === 0) {
    throw new Error(
      "The investor has no active commitment on this project to credit the receipt to. " +
        "Nothing was recorded — re-activate the commitment or add one first.",
    );
  }
  const shares = splitReceiptAcrossCommitments(
    i.receivedCents,
    commits.map((c) => ({ id: c.id, committedUsdMinor: BigInt(c.committed) })),
  );

  const credits: CreditReceiptResult["credits"] = [];
  for (const share of shares) {
    // Lock the wallet row: serialises with other wallet writers and the
    // drawdown-number allocation below.
    const [wallet] = await tx
      .select({ id: investorWallets.id })
      .from(investorWallets)
      .where(eq(investorWallets.commitmentId, share.commitmentId))
      .for("update")
      .limit(1);
    if (!wallet) throw new Error("Wallet not found for the investor's commitment.");

    const [numRow] = await tx
      .select({ n: sql<number>`coalesce(max(${capitalDrawdowns.drawdownNumber}), 0)::int` })
      .from(capitalDrawdowns)
      .where(eq(capitalDrawdowns.commitmentId, share.commitmentId));
    const drawdownNumber = Number(numRow?.n ?? 0) + 1;

    const [dd] = await tx
      .insert(capitalDrawdowns)
      .values({
        organizationId: i.organizationId,
        commitmentId: share.commitmentId,
        drawdownNumber,
        amountMinor: share.cents,
        currency: "USD",
        amountUsdMinor: share.cents,
        fxRateAtDrawdown: "1",
        requestedAt: i.receivedAt,
        dueDate: i.dueDate,
        receivedAt: i.receivedAt,
        status: "received",
        triggerReason: "milestone_call",
        paymentMethod: "bank_wire",
        paymentReference: i.wireRef,
        notes: `Capital call ${i.callRef} — wire received`,
        capitalCallAllocationId: i.allocationId,
        createdBy: i.actorUserId,
      })
      .returning({ id: capitalDrawdowns.id });

    // Same SQL-side increments as confirmDrawdownReceipt (composes under concurrency).
    const [w] = await tx
      .update(investorWallets)
      .set({
        availableBalanceUsdMinor: sql`${investorWallets.availableBalanceUsdMinor} + ${share.cents}`,
        totalDrawnUsdMinor: sql`${investorWallets.totalDrawnUsdMinor} + ${share.cents}`,
        lastActivityAt: i.receivedAt,
        updatedAt: new Date(),
      })
      .where(eq(investorWallets.id, wallet.id))
      .returning({
        available: investorWallets.availableBalanceUsdMinor,
        hold: investorWallets.holdBalanceUsdMinor,
      });
    const [wt] = await tx
      .insert(walletTransactions)
      .values({
        organizationId: i.organizationId,
        walletId: wallet.id,
        commitmentId: share.commitmentId,
        transactionType: "drawdown_received",
        amountUsdMinor: share.cents,
        amountOriginalMinor: share.cents,
        originalCurrency: "USD",
        fxRateAtTransaction: "1",
        balanceAvailableAfterUsdMinor: BigInt(w!.available),
        balanceHoldAfterUsdMinor: BigInt(w!.hold),
        drawdownId: dd!.id,
        description: `Capital call ${i.callRef} wire received`,
        externalReference: i.wireRef,
        occurredAt: i.receivedAt,
      })
      .returning({ id: walletTransactions.id });
    credits.push({
      commitmentId: share.commitmentId,
      drawdownId: dd!.id,
      walletTransactionId: wt!.id,
      usdMinor: share.cents.toString(),
    });
  }
  return { alreadyCredited: false, credits };
}
