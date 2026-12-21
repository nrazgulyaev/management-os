/**
 * Investor capital-account statement — PURE builder (wave 9).
 *
 * Replays the SAME two ledgers the capital account is built from
 * (capital-account-pure.ts: wallet_transactions + wallet_movements) into
 * dated lines, then rolls them forward for any date range. Nothing here
 * invents a number: the wallet-balance roll-forward is
 * (legacy available + hold) + (bucket cash), exactly the cash + hold of the
 * unified capital account, and the cumulative counters use the same
 * contributed / returned / profit / withdrawn definitions.
 *
 * The statement is denominated like the ledger it reads (USD minor units;
 * wallet_movements amounts are summed as stored, same as the capital account).
 */
import { APP_TIME_ZONE } from "@/lib/timezone";
import { movementCounts } from "@/lib/development/server/capital-account/capital-account-pure";

const ZERO = BigInt(0);
const abs = (v: bigint) => (v < ZERO ? -v : v);

export type StatementCategory =
  | "contribution"
  | "return_of_capital"
  | "profit_distribution"
  | "withdrawal"
  | "reinvest_in"
  | "reinvest_out"
  | "adjustment"
  | "hold";

export const CATEGORY_LABEL: Record<StatementCategory, string> = {
  contribution: "Contributions (capital called / paid in)",
  return_of_capital: "Distributions: return of capital",
  profit_distribution: "Distributions: profit",
  withdrawal: "Withdrawals",
  reinvest_in: "Reinvested in",
  reinvest_out: "Reinvested out",
  adjustment: "Adjustments / other",
  hold: "Holds (moves between available and hold)",
};

export const CATEGORY_ORDER: StatementCategory[] = [
  "contribution",
  "return_of_capital",
  "profit_distribution",
  "withdrawal",
  "reinvest_in",
  "reinvest_out",
  "adjustment",
  "hold",
];

export interface LegacyRow {
  id: string;
  walletId: string;
  transactionType: string;
  amountUsdMinor: bigint;
  description: string | null;
  occurredAt: Date;
  distributionId: string | null;
}

export interface MovementRow {
  id: string;
  walletId: string;
  movementType: string;
  affectsBalance: string;
  amountMinor: bigint;
  status: string;
  reason: string | null;
  effectedAt: Date;
  relatedDistributionId: string | null;
}

export interface WalletMeta {
  walletId: string;
  commitmentId: string;
  commitmentCode: string;
  projectId: string | null;
  projectName: string | null;
}

export interface StatementEntry {
  key: string;
  source: "wallet_transactions" | "wallet_movements";
  walletId: string;
  /** YYYY-MM-DD in the platform display timezone (Bali). */
  date: string;
  occurredAt: Date;
  type: string;
  category: StatementCategory;
  /** Signed effect on the wallet balance (available + hold + bucket cash). */
  cashEffect: bigint;
  /** Amount as recorded, unsigned — what the investor sees on the line. */
  amount: bigint;
  /** Counts toward the capital-account cumulative counters. */
  contributed: bigint;
  returned: bigint;
  profit: bigint;
  withdrawn: bigint;
  description: string;
  distributionId: string | null;
}

/** YYYY-MM-DD of an instant in the Bali display timezone. */
export function dateKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

const LEGACY_LABEL: Record<string, string> = {
  drawdown_received: "Capital call received",
  capital_return: "Return of capital",
  profit_distribution: "Profit distribution",
  wallet_withdrawal: "Withdrawal",
  wallet_reinvest_in: "Reinvested in",
  wallet_reinvest_out: "Reinvested out",
  wallet_hold_set: "Hold placed",
  wallet_hold_release: "Hold released",
  wallet_take_asset: "Asset taken",
  adjustment: "Adjustment",
};

const MOVEMENT_LABEL: Record<string, string> = {
  capital_contribution: "Capital contribution",
  capital_return: "Return of capital",
  profit_distribution: "Profit distribution",
  reinvestment_out: "Reinvested out",
  reinvestment_in: "Reinvested in",
  withdrawal_request: "Withdrawal request",
  withdrawal_executed: "Withdrawal",
  manual_adjustment: "Manual adjustment",
  residual_inventory_realloc: "Residual inventory re-allocation",
};

/** Legacy ledger row, replayed exactly like legacyTotalsFromLedger. */
export function legacyEntry(r: LegacyRow): StatementEntry {
  const a = r.amountUsdMinor;
  const base = {
    key: `tx:${r.id}`,
    source: "wallet_transactions" as const,
    walletId: r.walletId,
    date: dateKey(r.occurredAt),
    occurredAt: r.occurredAt,
    type: r.transactionType,
    distributionId: r.distributionId,
    description: r.description?.trim() || LEGACY_LABEL[r.transactionType] || r.transactionType,
    contributed: ZERO,
    returned: ZERO,
    profit: ZERO,
    withdrawn: ZERO,
  };
  switch (r.transactionType) {
    case "wallet_hold_set":
      return { ...base, category: "hold", cashEffect: ZERO, amount: abs(a) };
    case "wallet_hold_release":
      return { ...base, category: "hold", cashEffect: ZERO, amount: abs(a) };
    case "drawdown_received":
      return { ...base, category: "contribution", cashEffect: a, amount: abs(a), contributed: a };
    case "wallet_reinvest_in":
      return { ...base, category: "reinvest_in", cashEffect: a, amount: abs(a), contributed: a };
    case "capital_return":
      return { ...base, category: "return_of_capital", cashEffect: a, amount: abs(a), returned: a };
    case "profit_distribution":
      return { ...base, category: "profit_distribution", cashEffect: a, amount: abs(a), profit: a };
    case "wallet_withdrawal":
      return { ...base, category: "withdrawal", cashEffect: a, amount: abs(a), withdrawn: abs(a) };
    case "wallet_reinvest_out":
      return { ...base, category: "reinvest_out", cashEffect: a, amount: abs(a) };
    default:
      return { ...base, category: "adjustment", cashEffect: a, amount: abs(a) };
  }
}

/**
 * Movement row (recorded + reversed only — see movementCounts). Only the
 * 'cash' bucket moves the wallet balance; other buckets are recorded as
 * lines with a zero balance effect (they still feed the cumulative counters,
 * as in bucketsFromMovements).
 */
export function movementEntry(m: MovementRow): StatementEntry | null {
  if (!movementCounts(m.status)) return null;
  const a = m.amountMinor;
  const cashEffect = m.affectsBalance === "cash" ? a : ZERO;
  let category: StatementCategory = "adjustment";
  switch (m.movementType) {
    case "capital_contribution": category = "contribution"; break;
    case "capital_return": category = "return_of_capital"; break;
    case "profit_distribution": category = "profit_distribution"; break;
    case "withdrawal_executed":
    case "withdrawal_request": category = "withdrawal"; break;
    case "reinvestment_in": category = "reinvest_in"; break;
    case "reinvestment_out": category = "reinvest_out"; break;
    default: category = "adjustment";
  }
  const label = MOVEMENT_LABEL[m.movementType] ?? m.movementType;
  return {
    key: `mv:${m.id}`,
    source: "wallet_movements",
    walletId: m.walletId,
    date: dateKey(m.effectedAt),
    occurredAt: m.effectedAt,
    type: m.movementType,
    category,
    cashEffect,
    amount: abs(a),
    contributed: m.movementType === "capital_contribution" ? a : ZERO,
    returned: m.movementType === "capital_return" ? abs(a) : ZERO,
    profit: m.movementType === "profit_distribution" ? a : ZERO,
    withdrawn: m.movementType === "withdrawal_executed" ? abs(a) : ZERO,
    description: m.reason?.trim() || (m.status === "reversed" ? `${label} (reversed)` : label),
    distributionId: m.relatedDistributionId,
  };
}

export interface CategoryTotal {
  category: StatementCategory;
  label: string;
  /** Sum of signed balance effects in the period. */
  cashEffect: bigint;
  /** Sum of unsigned recorded amounts in the period. */
  amount: bigint;
  count: number;
}

export interface Cumulative {
  contributed: bigint;
  returned: bigint;
  profit: bigint;
  withdrawn: bigint;
  /** contributed - returned: capital not yet handed back. */
  unreturnedCapital: bigint;
}

export interface StatementSection {
  /** wallet-group key: project id or "company". */
  key: string;
  projectId: string | null;
  title: string;
  commitmentCodes: string[];
  openingBalance: bigint;
  closingBalance: bigint;
  movement: bigint;
  totals: CategoryTotal[];
  cumulativeAtClose: Cumulative;
  lines: StatementEntry[];
}

export interface InvestorStatement {
  from: string;
  to: string;
  sections: StatementSection[];
  total: {
    openingBalance: bigint;
    closingBalance: bigint;
    movement: bigint;
    totals: CategoryTotal[];
    cumulativeAtClose: Cumulative;
  };
}

function emptyCum(): Cumulative {
  return { contributed: ZERO, returned: ZERO, profit: ZERO, withdrawn: ZERO, unreturnedCapital: ZERO };
}

function totalsFor(entries: StatementEntry[]): CategoryTotal[] {
  return CATEGORY_ORDER.map((category) => {
    const rows = entries.filter((e) => e.category === category);
    return {
      category,
      label: CATEGORY_LABEL[category],
      cashEffect: rows.reduce((s, e) => s + e.cashEffect, ZERO),
      amount: rows.reduce((s, e) => s + e.amount, ZERO),
      count: rows.length,
    };
  }).filter((t) => t.count > 0);
}

function cumulative(entries: StatementEntry[]): Cumulative {
  const c = emptyCum();
  for (const e of entries) {
    c.contributed += e.contributed;
    c.returned += e.returned;
    c.profit += e.profit;
    c.withdrawn += e.withdrawn;
  }
  c.unreturnedCapital = c.contributed - c.returned;
  return c;
}

function sumCum(list: Cumulative[]): Cumulative {
  const c = emptyCum();
  for (const x of list) {
    c.contributed += x.contributed;
    c.returned += x.returned;
    c.profit += x.profit;
    c.withdrawn += x.withdrawn;
  }
  c.unreturnedCapital = c.contributed - c.returned;
  return c;
}

/**
 * Builds the statement for [from, to] (inclusive YYYY-MM-DD, Bali dates).
 * Opening = every entry dated before `from`; closing = opening + the period
 * movement. Entries dated after `to` are ignored. Wallets are grouped by the
 * commitment's project so each project/fund reconciles on its own.
 */
export function buildInvestorStatement(
  entries: ReadonlyArray<StatementEntry>,
  wallets: ReadonlyArray<WalletMeta>,
  from: string,
  to: string,
): InvestorStatement {
  const groups = new Map<string, { projectId: string | null; title: string; walletIds: Set<string>; codes: Set<string> }>();
  for (const w of wallets) {
    const key = w.projectId ?? "company";
    const g = groups.get(key) ?? {
      projectId: w.projectId,
      title: w.projectName ?? "Company-level / multi-project",
      walletIds: new Set<string>(),
      codes: new Set<string>(),
    };
    g.walletIds.add(w.walletId);
    g.codes.add(w.commitmentCode);
    groups.set(key, g);
  }

  const sections: StatementSection[] = [];
  for (const [key, g] of [...groups.entries()].sort((a, b) => a[1].title.localeCompare(b[1].title))) {
    const mine = entries.filter((e) => g.walletIds.has(e.walletId) && e.date <= to);
    const before = mine.filter((e) => e.date < from);
    const inPeriod = mine
      .filter((e) => e.date >= from)
      .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.key.localeCompare(b.key));
    const opening = before.reduce((s, e) => s + e.cashEffect, ZERO);
    const movement = inPeriod.reduce((s, e) => s + e.cashEffect, ZERO);
    sections.push({
      key,
      projectId: g.projectId,
      title: g.title,
      commitmentCodes: [...g.codes].sort(),
      openingBalance: opening,
      closingBalance: opening + movement,
      movement,
      totals: totalsFor(inPeriod),
      cumulativeAtClose: cumulative(mine),
      lines: inPeriod,
    });
  }

  const allLines = sections.flatMap((s) => s.lines);
  return {
    from,
    to,
    sections,
    total: {
      openingBalance: sections.reduce((s, x) => s + x.openingBalance, ZERO),
      closingBalance: sections.reduce((s, x) => s + x.closingBalance, ZERO),
      movement: sections.reduce((s, x) => s + x.movement, ZERO),
      totals: totalsFor(allLines),
      cumulativeAtClose: sumCum(sections.map((s) => s.cumulativeAtClose)),
    },
  };
}

/** Validates "YYYY-MM-DD" (real calendar date). */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Resolves a ?year=YYYY or ?from=&to= selection to an inclusive range. */
export function resolveRange(
  q: { year?: string | null; from?: string | null; to?: string | null },
  today: string,
): { from: string; to: string } | { error: string } {
  if (q.from || q.to) {
    if (!q.from || !q.to || !isIsoDate(q.from) || !isIsoDate(q.to)) return { error: "from and to must be valid YYYY-MM-DD dates" };
    if (q.from > q.to) return { error: "from must not be after to" };
    return { from: q.from, to: q.to };
  }
  const y = q.year && /^\d{4}$/.test(q.year) ? Number(q.year) : Number(today.slice(0, 4));
  if (y < 2000 || y > 2100) return { error: "year out of range" };
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

/* ------------------------------------------------------------------ */
/* Withholding summary (only from recorded register rows)              */
/* ------------------------------------------------------------------ */

export interface WithholdingRow {
  id: string;
  date: string;
  code: string;
  description: string;
  taxTypeId: string;
  taxTypeName: string;
  /** Rate stored on the tax type, percent (e.g. "2.0000"). */
  ratePercent: string;
  grossUsdMinor: bigint;
  withheldUsdMinor: bigint;
  relatedDistributionId: string | null;
}

export interface WithholdingGroup {
  taxTypeName: string;
  ratePercent: string;
  count: number;
  grossUsdMinor: bigint;
  withheldUsdMinor: bigint;
  netUsdMinor: bigint;
}

export interface WithholdingSummary {
  from: string;
  to: string;
  groups: WithholdingGroup[];
  rows: WithholdingRow[];
  grossUsdMinor: bigint;
  withheldUsdMinor: bigint;
  netUsdMinor: bigint;
}

export function summarizeWithholding(rows: ReadonlyArray<WithholdingRow>, from: string, to: string): WithholdingSummary {
  const by = new Map<string, WithholdingGroup>();
  for (const r of rows) {
    const k = `${r.taxTypeId}`;
    const g = by.get(k) ?? { taxTypeName: r.taxTypeName, ratePercent: r.ratePercent, count: 0, grossUsdMinor: ZERO, withheldUsdMinor: ZERO, netUsdMinor: ZERO };
    g.count += 1;
    g.grossUsdMinor += r.grossUsdMinor;
    g.withheldUsdMinor += r.withheldUsdMinor;
    g.netUsdMinor = g.grossUsdMinor - g.withheldUsdMinor;
    by.set(k, g);
  }
  const groups = [...by.values()].sort((a, b) => a.taxTypeName.localeCompare(b.taxTypeName));
  const gross = groups.reduce((s, g) => s + g.grossUsdMinor, ZERO);
  const withheld = groups.reduce((s, g) => s + g.withheldUsdMinor, ZERO);
  return { from, to, groups, rows: [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code)), grossUsdMinor: gross, withheldUsdMinor: withheld, netUsdMinor: gross - withheld };
}

/* ------------------------------------------------------------------ */
/* Distribution breakdown (from the STORED allocation, no recompute)   */
/* ------------------------------------------------------------------ */

export interface DistributionBreakdownInput {
  distributionType: string;
  totalAmountUsdMinor: bigint;
  /** All allocations of the distribution, aggregated (no per-investor detail leaves the server). */
  poolCapitalReturnUsdMinor: bigint;
  poolProfitUsdMinor: bigint;
  poolAllocationCount: number;
  mine: {
    commitmentCode: string;
    capitalReturnUsdMinor: bigint;
    profitUsdMinor: bigint;
    totalUsdMinor: bigint;
    outstandingCapitalAtDeclareUsdMinor: bigint;
    profitSharePercentUsed: string;
    status: string;
  };
}

export interface BreakdownStep {
  step: number;
  title: string;
  rule: string;
  poolUsdMinor: bigint;
  mineUsdMinor: bigint;
  /** Share of the step's pool, basis points (1/100 %), null if pool is 0. */
  shareBp: number | null;
}

export function distributionBreakdown(i: DistributionBreakdownInput): {
  steps: BreakdownStep[];
  mineTotalUsdMinor: bigint;
  poolTotalUsdMinor: bigint;
  shareOfTotalBp: number | null;
  sumsMatchTotal: boolean;
} {
  const bp = (num: bigint, den: bigint) => (den > ZERO ? Number((num * BigInt(10000)) / den) : null);
  const steps: BreakdownStep[] = [
    {
      step: 1,
      title: "Return of capital",
      rule: "Paid first, by commitment priority; commitments in the same tier share pro-rata to outstanding capital.",
      poolUsdMinor: i.poolCapitalReturnUsdMinor,
      mineUsdMinor: i.mine.capitalReturnUsdMinor,
      shareBp: bp(i.mine.capitalReturnUsdMinor, i.poolCapitalReturnUsdMinor),
    },
    {
      step: 2,
      title: "Profit share",
      rule: `Remaining amount split by weight = profit share % x capital drawn. Profit share used for your commitment: ${Number(i.mine.profitSharePercentUsed).toFixed(2)}%.`,
      poolUsdMinor: i.poolProfitUsdMinor,
      mineUsdMinor: i.mine.profitUsdMinor,
      shareBp: bp(i.mine.profitUsdMinor, i.poolProfitUsdMinor),
    },
  ];
  const poolTotal = i.poolCapitalReturnUsdMinor + i.poolProfitUsdMinor;
  return {
    steps,
    mineTotalUsdMinor: i.mine.totalUsdMinor,
    poolTotalUsdMinor: poolTotal,
    shareOfTotalBp: bp(i.mine.totalUsdMinor, poolTotal),
    sumsMatchTotal: i.mine.capitalReturnUsdMinor + i.mine.profitUsdMinor === i.mine.totalUsdMinor,
  };
}

/** USD minor units → "$1,234.50" / "-$1,234.50" (BigInt-safe, no float). */
export function fmtMinorUsd(v: bigint): string {
  const neg = v < ZERO;
  const a = abs(v);
  const whole = (a / BigInt(100)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (a % BigInt(100)).toString().padStart(2, "0");
  return `${neg ? "-" : ""}$${whole}.${frac}`;
}
