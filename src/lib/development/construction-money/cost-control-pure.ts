/**
 * Construction cost control — pure money math (no I/O, no DB imports).
 *
 * Conventions
 *  - Every amount is a BIGINT in minor units (1/100 of the major unit; USDT
 *    uses 1/1,000,000 like the rest of the ledger).
 *  - ROUNDING: every proportional calculation (retention %, % complete,
 *    currency conversion) is done in integer arithmetic and rounded HALF-UP
 *    (half away from zero for negatives) on the minor unit. No floats.
 *  - Percentages are exact: stored/handled as basis points (1% = 100 bps),
 *    so at most 2 decimal places of a percent are meaningful.
 */

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const BPS = BigInt(10_000);
const RATE_SCALE = BigInt(100_000_000); // 1e8, matches numeric(20,8)

export class MoneyInputError extends Error {}

const abs = (v: bigint) => (v < ZERO ? -v : v);
export const max0 = (v: bigint) => (v > ZERO ? v : ZERO);

/** num / den rounded half-up (half away from zero). den must be > 0. */
export function roundHalfUpDiv(num: bigint, den: bigint): bigint {
  if (den <= ZERO) throw new MoneyInputError("Division by a non-positive number.");
  const neg = num < ZERO;
  const n = abs(num);
  const q = (n * TWO + den) / (den * TWO);
  return neg ? -q : q;
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** Minor-unit scale of a currency (USDT 6 decimals, everything else 2). */
export function minorScale(currency: string): bigint {
  return currency === "USDT" ? BigInt(1_000_000) : BigInt(100);
}
function minorDecimals(currency: string): number {
  return currency === "USDT" ? 6 : 2;
}

/**
 * Parse a user-typed decimal ("12,500.50" / "12500.5") into minor units.
 * Refuses more decimals than the currency has (no silent rounding of money).
 */
export function parseMajorToMinor(
  input: string,
  currency: string,
  opts: { allowNegative?: boolean } = {},
): bigint {
  const raw = input.trim().replace(/[\s,]/g, "");
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!m) throw new MoneyInputError(`"${input}" is not a valid amount.`);
  const neg = !!m[1];
  if (neg && !opts.allowNegative) throw new MoneyInputError("Amount cannot be negative.");
  const dec = minorDecimals(currency);
  const frac = m[3] ?? "";
  if (frac.length > dec) {
    throw new MoneyInputError(`${currency} amounts have at most ${dec} decimal places.`);
  }
  const minor = BigInt(m[2] + frac.padEnd(dec, "0"));
  return neg ? -minor : minor;
}

/** "12500.50" for 1250050 (exact, for CSV / display). */
export function minorToDecimal(minor: bigint, currency = "USD"): string {
  const dec = minorDecimals(currency);
  const neg = minor < ZERO;
  const s = abs(minor).toString().padStart(dec + 1, "0");
  const out = `${s.slice(0, s.length - dec)}.${s.slice(s.length - dec)}`;
  return neg ? `-${out}` : out;
}

/** Percent ("7.5", 10, "12.25") -> basis points, exact; max 2 decimals. */
export function percentToBps(p: string | number): bigint {
  const s = typeof p === "number" ? String(p) : p.trim();
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new MoneyInputError(`"${p}" is not a valid percentage (max 2 decimals).`);
  return BigInt(m[1]) * BigInt(100) + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
}

export const MAX_RETENTION_PERCENT = 50;

export function parseRetentionPercent(p: string | number): bigint {
  const bps = percentToBps(p);
  if (bps > BigInt(MAX_RETENTION_PERCENT) * BigInt(100)) {
    throw new MoneyInputError(`Retention cannot exceed ${MAX_RETENTION_PERCENT}%.`);
  }
  return bps;
}

export function bpsToPercentString(bps: bigint): string {
  return (Number(bps) / 100).toFixed(2);
}

// ---------------------------------------------------------------------------
// FX (units of currency per 1 USD, as a decimal string like numeric(20,8))
// ---------------------------------------------------------------------------

function parseRateScaled(rate: string | number): bigint {
  const s = typeof rate === "number" ? rate.toFixed(8) : rate.trim();
  const m = /^(\d+)(?:\.(\d{1,12}))?$/.exec(s);
  if (!m) throw new MoneyInputError(`Invalid FX rate "${rate}".`);
  const frac = (m[2] ?? "").slice(0, 8).padEnd(8, "0");
  const scaled = BigInt(m[1]) * RATE_SCALE + BigInt(frac);
  if (scaled <= ZERO) throw new MoneyInputError("FX rate must be > 0.");
  return scaled;
}

/** Amount in `currency` minor units -> USD minor units (half-up). */
export function toUsdMinor(amountMinor: bigint, currency: string, unitsPerUsd: string | number): bigint {
  if (currency === "USD") return amountMinor;
  const rate = parseRateScaled(unitsPerUsd);
  // USDT minor is 1e-6; USD minor is 1e-2 -> multiply by 100 / 1e6.
  const num = amountMinor * RATE_SCALE * (currency === "USDT" ? BigInt(100) : ONE);
  const den = rate * (currency === "USDT" ? BigInt(1_000_000) : ONE);
  return roundHalfUpDiv(num, den);
}

/** USD minor units -> `currency` minor units (half-up). */
export function fromUsdMinor(usdMinor: bigint, currency: string, unitsPerUsd: string | number): bigint {
  if (currency === "USD") return usdMinor;
  const rate = parseRateScaled(unitsPerUsd);
  const num = usdMinor * rate * (currency === "USDT" ? BigInt(1_000_000) : ONE);
  const den = RATE_SCALE * (currency === "USDT" ? BigInt(100) : ONE);
  return roundHalfUpDiv(num, den);
}

// ---------------------------------------------------------------------------
// Progress claims + retention
// ---------------------------------------------------------------------------

/** Retention withheld from a gross claim: round-half-up(gross x bps / 10000). */
export function computeRetentionMinor(grossMinor: bigint, retentionBps: bigint): bigint {
  if (grossMinor <= ZERO || retentionBps <= ZERO) return ZERO;
  const r = roundHalfUpDiv(grossMinor * retentionBps, BPS);
  return r > grossMinor ? grossMinor : r;
}

export interface ClaimInput {
  /** Commitment value incl. approved variations. */
  contractValueMinor: bigint;
  /** Gross already claimed on live claims (draft/submitted/approved), excluding this one. */
  claimedBeforeMinor: bigint;
  mode: "amount" | "percent_to_date";
  amountMinor?: bigint;
  /** Cumulative % complete to date, e.g. "45" or "45.5". */
  percentToDate?: string | number;
  retentionBps: bigint;
}

export interface ClaimComputation {
  grossMinor: bigint;
  retentionMinor: bigint;
  netPayableMinor: bigint;
  cumulativeClaimedMinor: bigint;
  /** Cumulative claimed / contract value, basis points (rounded half-up). */
  percentCompleteBps: bigint;
  /** Contract value still claimable after this claim (never negative). */
  remainingMinor: bigint;
  overByMinor: bigint;
  withinCap: boolean;
}

export function computeClaim(i: ClaimInput): ClaimComputation {
  if (i.contractValueMinor <= ZERO) throw new MoneyInputError("The commitment has no value to claim against.");
  let gross: bigint;
  if (i.mode === "amount") {
    gross = i.amountMinor ?? ZERO;
  } else {
    const pct = percentToBps(i.percentToDate ?? "0");
    const target = roundHalfUpDiv(i.contractValueMinor * pct, BPS);
    gross = target - i.claimedBeforeMinor;
  }
  if (gross <= ZERO) {
    throw new MoneyInputError(
      i.mode === "amount"
        ? "Claim amount must be greater than zero."
        : "Percent complete must be higher than what has already been claimed.",
    );
  }
  const retentionMinor = computeRetentionMinor(gross, i.retentionBps);
  const cumulative = i.claimedBeforeMinor + gross;
  const overBy = max0(cumulative - i.contractValueMinor);
  return {
    grossMinor: gross,
    retentionMinor,
    netPayableMinor: gross - retentionMinor,
    cumulativeClaimedMinor: cumulative,
    percentCompleteBps: roundHalfUpDiv(cumulative * BPS, i.contractValueMinor),
    remainingMinor: max0(i.contractValueMinor - cumulative),
    overByMinor: overBy,
    withinCap: overBy === ZERO,
  };
}

/** Cumulative cap: claimed (all live claims) must not exceed commitment value + approved variations. */
export function claimCapError(
  c: Pick<ClaimComputation, "withinCap" | "overByMinor" | "cumulativeClaimedMinor">,
  contractValueMinor: bigint,
  currency: string,
): string | null {
  if (c.withinCap) return null;
  const f = (v: bigint) => `${minorToDecimal(v, currency)} ${currency}`;
  return (
    `Cumulative claims would reach ${f(c.cumulativeClaimedMinor)}, ${f(c.overByMinor)} more than the ` +
    `commitment value including approved variations (${f(contractValueMinor)}). ` +
    `Raise a change order first or reduce the claim.`
  );
}

/** Held retention on one invoice: retention - released, never negative. */
export function heldOf(retentionMinor: bigint, releasedMinor: bigint): bigint {
  return max0(retentionMinor - releasedMinor);
}

export interface RetentionClaimState {
  retentionMinor: bigint;
  releasedMinor: bigint;
}
export function summarizeRetention(claims: RetentionClaimState[]) {
  let withheld = ZERO;
  let released = ZERO;
  for (const c of claims) {
    withheld += c.retentionMinor;
    released += c.releasedMinor;
  }
  return { withheldMinor: withheld, releasedMinor: released, balanceMinor: max0(withheld - released) };
}

export interface ReleaseAllocation {
  id: string;
  amountMinor: bigint;
}
/** Spread a release over claims, oldest first (caller passes them in that order). */
export function allocateRelease(
  amountMinor: bigint,
  held: Array<{ id: string; heldMinor: bigint }>,
): ReleaseAllocation[] {
  if (amountMinor <= ZERO) throw new MoneyInputError("Release amount must be greater than zero.");
  const total = held.reduce((s, h) => s + max0(h.heldMinor), ZERO);
  if (amountMinor > total) {
    throw new MoneyInputError(
      `Only ${minorToDecimal(total)} is held; cannot release ${minorToDecimal(amountMinor)}.`,
    );
  }
  const out: ReleaseAllocation[] = [];
  let left = amountMinor;
  for (const h of held) {
    if (left === ZERO) break;
    const take = left < h.heldMinor ? left : max0(h.heldMinor);
    if (take > ZERO) {
      out.push({ id: h.id, amountMinor: take });
      left -= take;
    }
  }
  return out;
}

/** Display status for a claim: "paid" once everything payable (net + released retention) is settled. */
export function claimDisplayStatus(c: {
  status: string;
  totalMinor: bigint | null;
  paidMinor: bigint | null;
  retentionMinor: bigint;
  retentionReleasedMinor: bigint;
}): string {
  if (c.status !== "approved" || c.totalMinor === null || c.paidMinor === null) return c.status;
  const held = max0(c.retentionMinor - c.retentionReleasedMinor);
  const payableCap = max0(c.totalMinor - held);
  if (c.paidMinor >= c.totalMinor) return "paid";
  if (c.paidMinor >= payableCap) return held > ZERO ? "paid_retention_held" : "paid";
  return c.paidMinor > ZERO ? "part_paid" : "approved";
}

// ---------------------------------------------------------------------------
// Change orders -> budget / commitment
// ---------------------------------------------------------------------------

export interface CoApplication {
  usdMinor: bigint;
  /** Delta to the commitment, in the commitment's currency. */
  commitmentDeltaMinor: bigint | null;
}

/**
 * Convert a change order's cost impact (signed, in its own currency) into the
 * USD budget delta and, when linked, the commitment-currency delta.
 * Same currency as the commitment -> the commitment delta is the CO amount
 * itself (exact); otherwise it goes through USD at the commitment's FX.
 */
export function applyCoImpact(i: {
  impactMinor: bigint;
  impactCurrency: string;
  impactUnitsPerUsd: string | number;
  commitment?: { currency: string; fxRateAtCommit: string | number } | null;
}): CoApplication {
  const usd = toUsdMinor(i.impactMinor, i.impactCurrency, i.impactUnitsPerUsd);
  if (!i.commitment) return { usdMinor: usd, commitmentDeltaMinor: null };
  const delta =
    i.commitment.currency === i.impactCurrency
      ? i.impactMinor
      : fromUsdMinor(usd, i.commitment.currency, i.commitment.fxRateAtCommit);
  return { usdMinor: usd, commitmentDeltaMinor: delta };
}

// ---------------------------------------------------------------------------
// Cost report
// ---------------------------------------------------------------------------

export interface CostReportCategoryInput {
  categoryId: string;
  categoryCode: string;
  categoryName: string;
  originalBudgetUsd: bigint;
  approvedCoUsd: bigint;
  committedUsd: bigint;
  /** Invoices (non-draft payables) + payments not matched to an invoice, USD. */
  incurredUsd: bigint;
  /** Part of incurredUsd that is NOT tied to a commitment (direct bills / payments). */
  unlinkedIncurredUsd: bigint;
  /** Sum over commitments of max(commitment value - incurred on it, 0). */
  unclaimedOnCommitmentsUsd: bigint;
  paidUsd: bigint;
  retentionHeldUsd: bigint;
  pendingCoExposureUsd: bigint;
  overrideCostToCompleteUsd: bigint | null;
  overrideNote: string | null;
  /** Who set the manual estimate / when (display only; null when not overridden). */
  overrideSetByName?: string | null;
  overrideSetAt?: string | null;
}

export interface CostReportRow extends CostReportCategoryInput {
  revisedBudgetUsd: bigint;
  autoCostToCompleteUsd: bigint;
  costToCompleteUsd: bigint;
  anticipatedFinalCostUsd: bigint;
  /** anticipated final cost - revised budget; > 0 = overrun. */
  varianceUsd: bigint;
  /** variance / revised budget in bps; null when there is no budget. */
  variancePercentBps: bigint | null;
  isOverrun: boolean;
  isUnbudgeted: boolean;
  isOverridden: boolean;
  /** incurred / anticipated final cost in bps; null when AFC is 0. */
  percentCompleteBps: bigint | null;
}

/**
 * Cost-to-complete (auto) =
 *     max(revised budget - committed - unlinked incurred, 0)   // budget not yet spoken for
 *   + unclaimed value on open commitments                        // owed under contracts
 * Anticipated final cost = incurred to date + cost-to-complete.
 * (Unlinked spend is deducted from the uncommitted budget so a direct bill is
 * not counted twice: once in "incurred", once as remaining budget.)
 * A manual override replaces the whole cost-to-complete.
 */
export function buildCostReportRow(i: CostReportCategoryInput): CostReportRow {
  const revised = i.originalBudgetUsd + i.approvedCoUsd;
  const auto = max0(revised - i.committedUsd - i.unlinkedIncurredUsd) + i.unclaimedOnCommitmentsUsd;
  const ctc = i.overrideCostToCompleteUsd ?? auto;
  const afc = i.incurredUsd + ctc;
  const variance = afc - revised;
  return {
    ...i,
    revisedBudgetUsd: revised,
    autoCostToCompleteUsd: auto,
    costToCompleteUsd: ctc,
    anticipatedFinalCostUsd: afc,
    varianceUsd: variance,
    variancePercentBps: revised > ZERO ? roundHalfUpDiv(variance * BPS, revised) : null,
    isOverrun: variance > ZERO,
    isUnbudgeted: revised === ZERO && afc > ZERO,
    isOverridden: i.overrideCostToCompleteUsd !== null,
    percentCompleteBps: afc > ZERO ? roundHalfUpDiv(i.incurredUsd * BPS, afc) : null,
  };
}

export interface CostReportTotals {
  originalBudgetUsd: bigint;
  approvedCoUsd: bigint;
  revisedBudgetUsd: bigint;
  committedUsd: bigint;
  incurredUsd: bigint;
  paidUsd: bigint;
  retentionHeldUsd: bigint;
  costToCompleteUsd: bigint;
  anticipatedFinalCostUsd: bigint;
  varianceUsd: bigint;
  pendingCoExposureUsd: bigint;
  /** Project-level % complete = total incurred / total AFC (bps); null when AFC is 0. */
  percentCompleteBps: bigint | null;
}

export function buildCostReport(inputs: CostReportCategoryInput[]): { rows: CostReportRow[]; totals: CostReportTotals } {
  const rows = inputs.map(buildCostReportRow).sort((a, b) => a.categoryCode.localeCompare(b.categoryCode));
  const t: CostReportTotals = {
    originalBudgetUsd: ZERO, approvedCoUsd: ZERO, revisedBudgetUsd: ZERO, committedUsd: ZERO,
    incurredUsd: ZERO, paidUsd: ZERO, retentionHeldUsd: ZERO, costToCompleteUsd: ZERO,
    anticipatedFinalCostUsd: ZERO, varianceUsd: ZERO, pendingCoExposureUsd: ZERO, percentCompleteBps: null,
  };
  for (const r of rows) {
    t.originalBudgetUsd += r.originalBudgetUsd;
    t.approvedCoUsd += r.approvedCoUsd;
    t.revisedBudgetUsd += r.revisedBudgetUsd;
    t.committedUsd += r.committedUsd;
    t.incurredUsd += r.incurredUsd;
    t.paidUsd += r.paidUsd;
    t.retentionHeldUsd += r.retentionHeldUsd;
    t.costToCompleteUsd += r.costToCompleteUsd;
    t.anticipatedFinalCostUsd += r.anticipatedFinalCostUsd;
    t.varianceUsd += r.varianceUsd;
    t.pendingCoExposureUsd += r.pendingCoExposureUsd;
  }
  t.percentCompleteBps =
    t.anticipatedFinalCostUsd > ZERO ? roundHalfUpDiv(t.incurredUsd * BPS, t.anticipatedFinalCostUsd) : null;
  return { rows, totals: t };
}

function csvCell(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export const COST_REPORT_CSV_HEADER = [
  "Category code", "Category", "Original budget", "Approved change orders", "Revised budget",
  "Committed", "Invoiced / incurred", "Paid", "Retention held", "Cost to complete",
  "Cost to complete source", "Anticipated final cost", "Variance vs revised budget",
  "Variance %", "Pending change orders (exposure)", "Flag", "Override note", "% complete", "Override set by", "Override set at",
] as const;

/** All amounts are USD major units with 2 decimals. */
export function costReportToCsv(report: { rows: CostReportRow[]; totals: CostReportTotals }): string {
  const d = (v: bigint) => minorToDecimal(v, "USD");
  const lines: string[] = [COST_REPORT_CSV_HEADER.map(csvCell).join(",")];
  for (const r of report.rows) {
    lines.push([
      r.categoryCode, r.categoryName, d(r.originalBudgetUsd), d(r.approvedCoUsd), d(r.revisedBudgetUsd),
      d(r.committedUsd), d(r.incurredUsd), d(r.paidUsd), d(r.retentionHeldUsd), d(r.costToCompleteUsd),
      r.isOverridden ? "manual override" : "estimate", d(r.anticipatedFinalCostUsd), d(r.varianceUsd),
      r.variancePercentBps === null ? "" : (Number(r.variancePercentBps) / 100).toFixed(2),
      d(r.pendingCoExposureUsd), r.isUnbudgeted ? "unbudgeted" : r.isOverrun ? "overrun" : "", r.overrideNote ?? "",
      r.percentCompleteBps === null ? "" : (Number(r.percentCompleteBps) / 100).toFixed(2),
      r.overrideSetByName ?? "", r.overrideSetAt ?? "",
    ].map(csvCell).join(","));
  }
  const t = report.totals;
  lines.push([
    "", "TOTAL", d(t.originalBudgetUsd), d(t.approvedCoUsd), d(t.revisedBudgetUsd), d(t.committedUsd),
    d(t.incurredUsd), d(t.paidUsd), d(t.retentionHeldUsd), d(t.costToCompleteUsd), "",
    d(t.anticipatedFinalCostUsd), d(t.varianceUsd), "", d(t.pendingCoExposureUsd), "", "",
    t.percentCompleteBps === null ? "" : (Number(t.percentCompleteBps) / 100).toFixed(2), "", "",
  ].map(csvCell).join(","));
  return lines.join("\r\n") + "\r\n";
}

/** "12,500.50 USD" — exact, grouped, for display. */
export function formatMinorGrouped(minor: bigint | string, currency = "USD"): string {
  const d = minorToDecimal(typeof minor === "string" ? BigInt(minor) : minor, currency);
  const neg = d.startsWith("-");
  const [int, frac] = (neg ? d.slice(1) : d).split(".");
  return `${neg ? "-" : ""}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac} ${currency}`;
}
