import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import {
  capitalCommitments,
  investorWallets,
  walletTransactions,
} from "@/lib/db/schema/investor-capital";
import { walletMovements } from "@/lib/db/schema/wallet-movements";
import { residualUnitOwnershipShares } from "@/lib/db/schema/residual-inventory";
import {
  bucketsFromMovements,
  legacyTotalsFromLedger,
  residualWalletFor,
  sumAccounts,
  unifiedCapitalAccount,
  type CapitalAccount,
} from "./capital-account-pure";
import { errorText } from "@/lib/errors/user-error-pure";

/**
 * Capital-account recompute (Phase 4 #4). Rebuilds every wallet balance from
 * its source ledgers and writes it back under a row lock, so a concurrent
 * drawdown / distribution / withdrawal (which update the same row) is
 * serialised instead of lost:
 *   - legacy columns (available, hold, lifetime totals) ← wallet_transactions
 *   - bucket columns (cash, reinvestment, committed, pending) ← wallet_movements
 *     (recorded + reversed rows; pending requests never moved money)
 *   - residual inventory ← the investor's ownership claims, on ONE wallet
 *   - economic ← the unified account (both ledgers + residual)
 */

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

interface WalletRef {
  id: string;
  organizationId: string;
  investorId: string;
  createdAt: Date;
  reinvestPendingUsdMinor: bigint;
}

async function walletRefs(
  db: DB | Tx,
  scope: { organizationId?: string; investorId?: string },
): Promise<WalletRef[]> {
  const conds = [];
  if (scope.organizationId) conds.push(eq(investorWallets.organizationId, scope.organizationId));
  if (scope.investorId) conds.push(eq(capitalCommitments.investorId, scope.investorId));
  const rows = await db
    .select({
      id: investorWallets.id,
      organizationId: investorWallets.organizationId,
      investorId: capitalCommitments.investorId,
      createdAt: investorWallets.createdAt,
      reinvestPendingUsdMinor: investorWallets.reinvestPendingUsdMinor,
    })
    .from(investorWallets)
    .innerJoin(capitalCommitments, eq(capitalCommitments.id, investorWallets.commitmentId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(investorWallets.createdAt));
  return rows.map((r) => ({
    ...r,
    reinvestPendingUsdMinor: BigInt(r.reinvestPendingUsdMinor ?? 0),
  }));
}

async function residualByInvestor(db: DB | Tx, investorIds: string[]): Promise<Map<string, bigint>> {
  const m = new Map<string, bigint>();
  if (investorIds.length === 0) return m;
  const rows = await db
    .select({ investorId: residualUnitOwnershipShares.investorId, claim: residualUnitOwnershipShares.economicClaimMinor })
    .from(residualUnitOwnershipShares)
    .where(inArray(residualUnitOwnershipShares.investorId, investorIds));
  for (const r of rows) {
    if (!r.investorId) continue;
    m.set(r.investorId, (m.get(r.investorId) ?? BigInt(0)) + BigInt(r.claim ?? 0));
  }
  return m;
}

async function walletAccount(
  db: DB | Tx,
  w: WalletRef,
  residual: bigint,
): Promise<{ account: CapitalAccount; legacy: ReturnType<typeof legacyTotalsFromLedger>; buckets: ReturnType<typeof bucketsFromMovements> }> {
  const [txs, movs] = await Promise.all([
    db
      .select({ transactionType: walletTransactions.transactionType, amountUsdMinor: walletTransactions.amountUsdMinor })
      .from(walletTransactions)
      .where(and(eq(walletTransactions.walletId, w.id), eq(walletTransactions.organizationId, w.organizationId))),
    db
      .select({
        movementType: walletMovements.movementType,
        affectsBalance: walletMovements.affectsBalance,
        amountMinor: walletMovements.amountMinor,
        status: walletMovements.status,
      })
      .from(walletMovements)
      .where(and(eq(walletMovements.walletId, w.id), eq(walletMovements.organizationId, w.organizationId))),
  ]);
  const legacy = legacyTotalsFromLedger(txs.map((t) => ({ transactionType: t.transactionType, amountUsdMinor: BigInt(t.amountUsdMinor) })));
  const buckets = bucketsFromMovements(movs.map((m) => ({ ...m, amountMinor: BigInt(m.amountMinor) })));
  return { account: unifiedCapitalAccount(legacy, buckets, residual, w.reinvestPendingUsdMinor), legacy, buckets };
}

/** Live unified capital account for one investor (page reader). */
export async function computeInvestorCapitalAccount(
  db: DB,
  organizationId: string,
  investorId: string,
): Promise<{ total: CapitalAccount; wallets: Array<{ walletId: string; account: CapitalAccount }> }> {
  const refs = await walletRefs(db, { organizationId, investorId });
  const residual = (await residualByInvestor(db, [investorId])).get(investorId) ?? BigInt(0);
  const holder = residualWalletFor(refs);
  const wallets = [];
  for (const w of refs) {
    const { account } = await walletAccount(db, w, w.id === holder ? residual : BigInt(0));
    wallets.push({ walletId: w.id, account });
  }
  return { total: sumAccounts(wallets.map((w) => w.account)), wallets };
}

export interface RecomputeResult {
  recomputed: number;
  healed: number;
  failed: number;
  errors: string[];
}

/** Recompute + persist. Scope by org / investor; no scope = every wallet (cron). */
export async function recomputeWallets(
  db: DB,
  scope: { organizationId?: string; investorId?: string } = {},
): Promise<RecomputeResult> {
  const refs = await walletRefs(db, scope);
  const residual = await residualByInvestor(db, [...new Set(refs.map((r) => r.investorId))]);
  const byInvestor = new Map<string, WalletRef[]>();
  for (const r of refs) byInvestor.set(r.investorId, [...(byInvestor.get(r.investorId) ?? []), r]);
  const holders = new Set([...byInvestor.values()].map((ws) => residualWalletFor(ws)).filter(Boolean) as string[]);

  const res: RecomputeResult = { recomputed: 0, healed: 0, failed: 0, errors: [] };
  for (const w of refs) {
    try {
      const healed = await db.transaction(async (tx) => {
        const [cur] = await tx
          .select()
          .from(investorWallets)
          .where(and(eq(investorWallets.id, w.id), eq(investorWallets.organizationId, w.organizationId)))
          .for("update")
          .limit(1);
        if (!cur) return false;
        const { account, legacy, buckets } = await walletAccount(
          tx,
          w,
          holders.has(w.id) ? (residual.get(w.investorId) ?? BigInt(0)) : BigInt(0),
        );
        const next = {
          availableBalanceUsdMinor: legacy.available,
          holdBalanceUsdMinor: legacy.hold,
          totalDrawnUsdMinor: legacy.drawn,
          totalReturnedCapitalUsdMinor: legacy.returned,
          totalProfitDistributedUsdMinor: legacy.profit,
          totalWithdrawnUsdMinor: legacy.withdrawn,
          totalReinvestedUsdMinor: legacy.reinvested,
          cashBalanceMinor: buckets.cash,
          reinvestmentBalanceMinor: buckets.reinvestment,
          committedBalanceMinor: buckets.committed,
          pendingDistributionMinor: buckets.pendingDistribution,
        };
        const drift = (Object.keys(next) as Array<keyof typeof next>).some(
          (k) => BigInt(cur[k] ?? 0) !== next[k],
        );
        await tx
          .update(investorWallets)
          .set({
            ...next,
            residualInventoryValueMinor: account.residualInventory,
            economicBalanceMinor: account.economic,
            lastRecomputedAt: new Date(),
          })
          .where(and(eq(investorWallets.id, w.id), eq(investorWallets.organizationId, w.organizationId)));
        return drift;
      });
      res.recomputed++;
      if (healed) res.healed++;
    } catch (e) {
      res.failed++;
      res.errors.push(`wallet ${w.id}: ${errorText(e)}`);
    }
  }
  return res;
}
