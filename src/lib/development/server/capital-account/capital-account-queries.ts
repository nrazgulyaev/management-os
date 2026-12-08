import "server-only";

import { and, desc, eq} from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import {
  investorWallets,
  capitalCommitments,
  walletTransactions,
} from "@/lib/db/schema/investor-capital";
import { walletMovements } from "@/lib/db/schema/wallet-movements";
import { requireOrgId } from "@/features/auth/require-org";
import { computeInvestorCapitalAccount } from "./capital-account-recompute";

/**
 * Get the unified capital account view for one investor: aggregated
 * balances across every wallet/commitment they hold.
 */
export async function getInvestorCapitalAccount(investorId: string) {
  const db = requireDb();
  const organizationId = await requireOrgId();
  const wallets = await db
    .select({
      id: investorWallets.id,
      commitmentId: investorWallets.commitmentId,
      cashBalanceMinor: investorWallets.cashBalanceMinor,
      economicBalanceMinor: investorWallets.economicBalanceMinor,
      reinvestmentBalanceMinor: investorWallets.reinvestmentBalanceMinor,
      committedBalanceMinor: investorWallets.committedBalanceMinor,
      pendingDistributionMinor: investorWallets.pendingDistributionMinor,
      residualInventoryValueMinor: investorWallets.residualInventoryValueMinor,
      lastRecomputedAt: investorWallets.lastRecomputedAt,
      availableBalanceUsdMinor: investorWallets.availableBalanceUsdMinor,
      totalDrawnUsdMinor: investorWallets.totalDrawnUsdMinor,
      totalReturnedCapitalUsdMinor:
        investorWallets.totalReturnedCapitalUsdMinor,
      totalProfitDistributedUsdMinor:
        investorWallets.totalProfitDistributedUsdMinor,
      totalWithdrawnUsdMinor: investorWallets.totalWithdrawnUsdMinor,
    })
    .from(investorWallets)
    .innerJoin(
      capitalCommitments,
      eq(capitalCommitments.id, investorWallets.commitmentId),
    )
    .where(
      and(
        eq(capitalCommitments.investorId, investorId),
        eq(capitalCommitments.organizationId, organizationId),
      ),
    );

  // Unified account (Phase 4 #4): both wallet ledgers + residual claims,
  // computed live so a drawdown / distribution shows up immediately.
  const unified = await computeInvestorCapitalAccount(db, organizationId, investorId);
  const u = unified.total;
  const ledger = {
    contributed: Number(u.contributed),
    returnedCapital: Number(u.returnedCapital),
    profitDistributed: Number(u.profitDistributed),
    withdrawn: Number(u.withdrawn),
    hold: Number(u.hold),
  };
  const totals = {
    cash: Number(u.cash),
    economic: Number(u.economic),
    reinvestment: Number(u.reinvestment),
    committed: Number(u.committed),
    pendingDistribution: Number(u.pendingDistribution),
    residualInventory: Number(u.residualInventory),
  };
  return { wallets, totals, ledger };
}

/**
 * Legacy wallet ledger (drawdowns received, distributions executed,
 * internal withdraw / reinvest / hold) for one investor — the activity the
 * capital-account page never showed.
 */
export async function listInvestorWalletTransactions(investorId: string, limit = 50) {
  const db = requireDb();
  const organizationId = await requireOrgId();
  return db
    .select({
      id: walletTransactions.id,
      walletId: walletTransactions.walletId,
      transactionType: walletTransactions.transactionType,
      amountUsdMinor: walletTransactions.amountUsdMinor,
      description: walletTransactions.description,
      occurredAt: walletTransactions.occurredAt,
    })
    .from(walletTransactions)
    .innerJoin(capitalCommitments, eq(capitalCommitments.id, walletTransactions.commitmentId))
    .where(
      and(
        eq(walletTransactions.organizationId, organizationId),
        eq(capitalCommitments.organizationId, organizationId),
        eq(capitalCommitments.investorId, investorId),
      ),
    )
    .orderBy(desc(walletTransactions.occurredAt))
    .limit(limit);
}

export async function listWalletMovements(filters?: {
  investorId?: string;
  walletId?: string;
  limit?: number;
}) {
  const db = requireDb();
  const organizationId = await requireOrgId();
  // Always-on org predicate — not gated on the optional investor/wallet filters.
  const conditions = [
    eq(walletMovements.organizationId, organizationId),
  ] as Array<ReturnType<typeof eq>>;
  if (filters?.investorId) {
    conditions.push(eq(walletMovements.investorId, filters.investorId));
  }
  if (filters?.walletId) {
    conditions.push(eq(walletMovements.walletId, filters.walletId));
  }
  return db
    .select()
    .from(walletMovements)
    .where(and(...conditions))
    .orderBy(desc(walletMovements.effectedAt))
    .limit(filters?.limit ?? 100);
}

export async function getWalletMovement(id: string) {
  const db = requireDb();
  const organizationId = await requireOrgId();
  const [row] = await db
    .select()
    .from(walletMovements)
    .where(
      and(
        eq(walletMovements.id, id),
        eq(walletMovements.organizationId, organizationId),
      ),
    )
    .limit(1);
  return row ?? null;
}
