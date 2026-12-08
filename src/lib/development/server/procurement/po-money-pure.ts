/**
 * Pure money math for turning an awarded quotation into a purchase order +
 * a budget commitment (Phase 4 #4 — construction money). No DB / server
 * imports so it is unit-testable.
 *
 * Conventions (match dev_transactions / dev_commitments_ledger):
 *   - amounts are BIGINT minor units of their currency (cents; USDT = 6dp)
 *   - fx rate = units of `currency` per 1 USD, so usd = original / fx
 *
 * The bug this replaces: selectQuotation copied the IDR quotation total
 * straight into total_amount_usd_minor with fx 1.0 (an IDR 880,000 PO read as
 * USD 880,000), and put the WHOLE quote total into the line's unit price, so
 * the generated line total became total × quantity.
 */

export function minorScale(currency: string): bigint {
  return currency === "USDT" ? BigInt(1_000_000) : BigInt(100);
}

/** Original-currency minor → USD minor at `fx` (currency per 1 USD). */
export function toUsdMinor(amountMinor: bigint, currency: string, fx: number): bigint {
  if (currency === "USD") return amountMinor;
  if (!(fx > 0)) throw new Error(`Invalid FX rate for ${currency}`);
  const majors = Number(amountMinor) / Number(minorScale(currency));
  return BigInt(Math.round((majors / fx) * 100));
}

/** numeric(20,8)-safe string for the fx columns. */
export function fxString(fx: number): string {
  return fx.toFixed(8);
}

export interface PoMoney {
  fx: string;
  totalOriginalMinor: bigint;
  totalUsdMinor: bigint;
  unitPriceOriginalMinor: bigint;
  unitPriceUsdMinor: bigint;
}

/**
 * Header + single-line money for a PO built from a quotation total.
 * Unit price = total / quantity (rounded half-up to the minor unit), so the
 * DB-generated line_total (unit × qty) lands within rounding of the header.
 */
export function poMoneyFromQuotation(input: {
  totalMinor: bigint;
  currency: string;
  quantity: string | number;
  fx: number;
}): PoMoney {
  const qty = Number(input.quantity);
  if (!(qty > 0)) throw new Error("Purchase request quantity must be > 0");
  const totalUsd = toUsdMinor(input.totalMinor, input.currency, input.fx);
  const unitOrig = BigInt(Math.round(Number(input.totalMinor) / qty));
  const unitUsd = BigInt(Math.round(Number(totalUsd) / qty));
  return {
    fx: fxString(input.currency === "USD" ? 1 : input.fx),
    totalOriginalMinor: input.totalMinor,
    totalUsdMinor: totalUsd,
    unitPriceOriginalMinor: unitOrig,
    unitPriceUsdMinor: unitUsd,
  };
}

export interface BudgetPosition {
  budgetedUsdMinor: bigint;
  /** Open commitments, net of what has already been paid against them. */
  committedRemainingUsdMinor: bigint;
  actualUsdMinor: bigint;
}

/** What is still free to commit: budget − remaining commitments − actuals. */
export function availableUsdMinor(p: BudgetPosition): bigint {
  return p.budgetedUsdMinor - p.committedRemainingUsdMinor - p.actualUsdMinor;
}

/**
 * Award preview for one category: how much is free before, after the new
 * commitments, and whether this award pushes it over budget. A category with
 * no budget line at all is flagged `unbudgeted` (any spend is over).
 */
export function awardImpact(p: BudgetPosition, newCommitUsdMinor: bigint): {
  availableBefore: bigint;
  availableAfter: bigint;
  overBudget: boolean;
  unbudgeted: boolean;
} {
  const availableBefore = availableUsdMinor(p);
  const availableAfter = availableBefore - newCommitUsdMinor;
  return {
    availableBefore,
    availableAfter,
    overBudget: availableAfter < BigInt(0),
    unbudgeted: p.budgetedUsdMinor === BigInt(0),
  };
}

/**
 * Pre-pick the budget category whose name / code matches a purchase
 * request's free-text material category. "" when nothing matches.
 */
export function guessBudgetCategory(
  materialCategory: string | null | undefined,
  categories: ReadonlyArray<{ id: string; code: string; name: string }>,
): string {
  const needle = (materialCategory ?? "").trim().toLowerCase();
  if (!needle) return "";
  const exact = categories.find(
    (c) => c.name.toLowerCase() === needle || c.code.toLowerCase() === needle,
  );
  if (exact) return exact.id;
  const partial = categories.filter(
    (c) => c.name.toLowerCase().includes(needle) || needle.includes(c.name.toLowerCase()),
  );
  // Ambiguous partial matches are not guessed — the operator picks.
  return partial.length === 1 ? partial[0].id : "";
}
