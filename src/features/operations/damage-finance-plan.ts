/**
 * Damage report → finance bridge: the pure decision of WHAT a damage-report
 * transition posts to the ledger. Kept free of DB / server imports so it is
 * unit-testable; the poster (damage-finance.ts) executes the plan.
 *
 * Money model (one `actual_cost_minor` per report):
 *   - Repair cost → expense_lines (expense_type "damage_repair") as soon as
 *     the report reaches repaired / charged with a cost. Who bears it follows
 *     damage_reports.owner_chargeable: owner → reaches the owner statement;
 *     otherwise management → company P&L only.
 *   - Charged to the guest → revenue_lines ("damage_recovery") + a line on
 *     the guest folio (booking_charges) when the report is tied to a booking.
 * Each posted row is linked back on the report; a later transition with a
 * different cost UPDATES the linked rows (never posts a second time).
 */

export const DAMAGE_EXPENSE_TYPE = "damage_repair";
export const DAMAGE_RECOVERY_REVENUE_TYPE = "damage_recovery";
export const DAMAGE_FINANCE_SOURCE = "damage_report";

/** Statuses at which the repair cost is real and should be expensed. */
const EXPENSE_STATUSES = new Set(["repaired", "charged"]);

export type PostingStep = "create" | "update" | "none";

export interface DamagePostingInput {
  status: string;
  actualCostMinor: bigint | null;
  ownerChargeable: boolean;
  bookingId: string | null;
  expenseLineId: string | null;
  recoveryRevenueLineId: string | null;
  bookingChargeId: string | null;
}

export interface DamagePostingPlan {
  expense: PostingStep;
  recovery: PostingStep;
  folio: PostingStep;
  costBearer: "owner" | "management";
}

export function planDamagePosting(i: DamagePostingInput): DamagePostingPlan {
  const hasCost = i.actualCostMinor != null && i.actualCostMinor > BigInt(0);
  const costBearer = i.ownerChargeable ? "owner" : "management";

  let expense: PostingStep = "none";
  if (hasCost && (EXPENSE_STATUSES.has(i.status) || i.expenseLineId)) {
    expense = i.expenseLineId ? "update" : "create";
  }

  let recovery: PostingStep = "none";
  let folio: PostingStep = "none";
  const charged = i.status === "charged" || i.recoveryRevenueLineId != null;
  if (hasCost && charged) {
    recovery = i.recoveryRevenueLineId ? "update" : "create";
    if (i.bookingId) folio = i.bookingChargeId ? "update" : "create";
  }

  return { expense, recovery, folio, costBearer };
}

/** booking_charges.amount is numeric major units; actual_cost is minor (×100). */
export function minorToMajorString(minor: bigint): string {
  const neg = minor < BigInt(0);
  const abs = neg ? -minor : minor;
  const whole = abs / BigInt(100);
  const cents = (abs % BigInt(100)).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${whole.toString()}.${cents}`;
}
