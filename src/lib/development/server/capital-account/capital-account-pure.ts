/**
 * Investor capital account — derived from the two wallet ledgers (Stage
 * 10.7 Phase 4 #4 "capital-account recompute"). PURE, unit-testable.
 *
 * Two writers grew up side by side and each money event lives in exactly
 * ONE of them:
 *   wallet_transactions (legacy, USD, signed) — drawdowns received,
 *     distributions executed, internal withdraw / reinvest / hold / adjust.
 *     Maintains available / hold + lifetime totals on investor_wallets.
 *   wallet_movements (newer, bucketed) — capital-account controls and
 *     investor-portal requests. Maintains cash / reinvestment / committed /
 *     pending_distribution.
 * The capital-account page only read the second ledger, so an investor who
 * had funded $300k through drawdowns showed $0. The unified account below
 * adds both; the recompute job also heals any drift in the stored columns.
 */

const ZERO = BigInt(0);
const abs = (v: bigint) => (v < ZERO ? -v : v);

export interface LegacyTx {
  transactionType: string;
  /** Signed USD minor (positive = into the wallet). */
  amountUsdMinor: bigint;
}

export interface LegacyTotals {
  available: bigint;
  hold: bigint;
  drawn: bigint;
  returned: bigint;
  profit: bigint;
  withdrawn: bigint;
  reinvested: bigint;
}

/**
 * Replays the legacy ledger exactly as the actions write it
 * (drawdown-actions / distribution-actions / wallet-actions):
 *   hold_set +a     available −a, hold +a   (amount stored positive)
 *   hold_release +a available +a, hold −a
 *   everything else available += signed amount
 */
export function legacyTotalsFromLedger(txs: ReadonlyArray<LegacyTx>): LegacyTotals {
  const t: LegacyTotals = { available: ZERO, hold: ZERO, drawn: ZERO, returned: ZERO, profit: ZERO, withdrawn: ZERO, reinvested: ZERO };
  for (const x of txs) {
    const a = x.amountUsdMinor;
    switch (x.transactionType) {
      case "wallet_hold_set":
        t.available -= abs(a);
        t.hold += abs(a);
        break;
      case "wallet_hold_release":
        t.available += abs(a);
        t.hold -= abs(a);
        break;
      case "drawdown_received":
        t.available += a;
        t.drawn += a;
        break;
      case "wallet_reinvest_in":
        t.available += a;
        t.drawn += a;
        break;
      case "capital_return":
        t.available += a;
        t.returned += a;
        break;
      case "profit_distribution":
        t.available += a;
        t.profit += a;
        break;
      case "wallet_withdrawal":
        t.available += a;
        t.withdrawn += abs(a);
        break;
      case "wallet_reinvest_out":
        t.available += a;
        t.reinvested += abs(a);
        break;
      default:
        t.available += a; // adjustment, take_asset, …
    }
  }
  return t;
}

export interface Movement {
  movementType: string;
  affectsBalance: string;
  amountMinor: bigint;
  status: string;
}

export interface MovementBuckets {
  cash: bigint;
  reinvestment: bigint;
  committed: bigint;
  pendingDistribution: bigint;
  contributed: bigint;
  returned: bigint;
  profit: bigint;
  withdrawn: bigint;
}

/**
 * Movements that changed a balance: 'recorded' and 'reversed' (a reversal
 * marks the original 'reversed' AND writes a recorded mirror, so both must
 * count to net to zero). 'pending' requests and 'voided' rows never moved
 * money.
 */
export function movementCounts(status: string): boolean {
  return status === "recorded" || status === "reversed";
}

export function bucketsFromMovements(movs: ReadonlyArray<Movement>): MovementBuckets {
  const b: MovementBuckets = {
    cash: ZERO, reinvestment: ZERO, committed: ZERO, pendingDistribution: ZERO,
    contributed: ZERO, returned: ZERO, profit: ZERO, withdrawn: ZERO,
  };
  for (const m of movs) {
    if (!movementCounts(m.status)) continue;
    const a = m.amountMinor;
    if (m.affectsBalance === "cash") b.cash += a;
    else if (m.affectsBalance === "reinvestment") b.reinvestment += a;
    else if (m.affectsBalance === "committed") b.committed += a;
    else if (m.affectsBalance === "pending_distribution") b.pendingDistribution += a;
    if (m.movementType === "capital_contribution") b.contributed += a;
    else if (m.movementType === "capital_return") b.returned += abs(a);
    else if (m.movementType === "profit_distribution") b.profit += a;
    else if (m.movementType === "withdrawal_executed") b.withdrawn += abs(a);
  }
  return b;
}

export interface CapitalAccount {
  /** Capital paid in (drawdowns + recorded contributions). */
  contributed: bigint;
  returnedCapital: bigint;
  profitDistributed: bigint;
  withdrawn: bigint;
  /** Cash sitting in the wallet(s): legacy available + bucket cash. */
  cash: bigint;
  hold: bigint;
  reinvestment: bigint;
  committed: bigint;
  pendingDistribution: bigint;
  residualInventory: bigint;
  /** cash + hold + reinvestment + pending + residual. */
  economic: bigint;
}

export function unifiedCapitalAccount(
  legacy: LegacyTotals,
  b: MovementBuckets,
  residualInventory: bigint,
  reinvestPending: bigint = ZERO,
): CapitalAccount {
  const cash = legacy.available + b.cash;
  const reinvestment = reinvestPending + b.reinvestment;
  return {
    contributed: legacy.drawn + b.contributed,
    returnedCapital: legacy.returned + b.returned,
    profitDistributed: legacy.profit + b.profit,
    withdrawn: legacy.withdrawn + b.withdrawn,
    cash,
    hold: legacy.hold,
    reinvestment,
    committed: b.committed,
    pendingDistribution: b.pendingDistribution,
    residualInventory,
    economic: cash + legacy.hold + reinvestment + b.pendingDistribution + residualInventory,
  };
}

export function sumAccounts(accts: ReadonlyArray<CapitalAccount>): CapitalAccount {
  const z: CapitalAccount = {
    contributed: ZERO, returnedCapital: ZERO, profitDistributed: ZERO, withdrawn: ZERO,
    cash: ZERO, hold: ZERO, reinvestment: ZERO, committed: ZERO, pendingDistribution: ZERO,
    residualInventory: ZERO, economic: ZERO,
  };
  for (const a of accts) for (const k of Object.keys(z) as Array<keyof CapitalAccount>) z[k] += a[k];
  return z;
}

/**
 * Residual-inventory claims are per INVESTOR, wallets per commitment: put
 * the investor's claim on ONE wallet (the oldest) so totals don't multiply
 * by the number of commitments (the old job credited every wallet).
 */
export function residualWalletFor(
  wallets: ReadonlyArray<{ id: string; createdAt: Date }>,
): string | null {
  if (wallets.length === 0) return null;
  return [...wallets].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))[0].id;
}

/**
 * What an investor may withdraw from one wallet: BOTH ledgers' cash — the
 * bucket cash (distributions recorded via capital-account controls) plus the
 * legacy available balance (drawdowns, executed distributions). Founder
 * decision 2026-12-08: the portal withdraw uses the total available amount.
 * Negative balances (drift) never add to the total.
 */
export function withdrawableCash(w: { cashBalanceMinor: bigint; availableBalanceUsdMinor: bigint }): bigint {
  const pos = (v: bigint) => (v > ZERO ? v : ZERO);
  return pos(w.cashBalanceMinor) + pos(w.availableBalanceUsdMinor);
}

/**
 * Splits a withdrawal across the two ledgers: bucket cash first, the rest
 * from the legacy available balance. Returns null when the wallet can't
 * cover the amount.
 */
export function splitWithdrawal(
  amount: bigint,
  w: { cashBalanceMinor: bigint; availableBalanceUsdMinor: bigint },
): { fromCash: bigint; fromAvailable: bigint } | null {
  if (amount <= ZERO || amount > withdrawableCash(w)) return null;
  const cash = w.cashBalanceMinor > ZERO ? w.cashBalanceMinor : ZERO;
  const fromCash = amount < cash ? amount : cash;
  return { fromCash, fromAvailable: amount - fromCash };
}
