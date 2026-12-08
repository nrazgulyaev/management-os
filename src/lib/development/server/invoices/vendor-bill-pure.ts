/**
 * Vendor bill ↔ purchase order ↔ goods receipt match (Phase 4 #4). Pure —
 * unit-testable, no DB imports. All amounts are minor units of the PO's
 * currency (a bill linked to a PO must be in the PO's currency).
 *
 *   poTotal        — what we agreed to pay (PO header, original currency)
 *   receivedValue  — what physically arrived (Σ delivered qty × unit price;
 *                    a PO confirmed "fully delivered" without quantities
 *                    counts as fully received)
 *   billedOther    — subtotal of the PO's OTHER live bills
 *   billSubtotal   — this bill's subtotal (tax excluded: the PO is net)
 *
 * matched          — everything billed so far has been received
 * awaiting_receipt — within the PO, but billed ahead of delivery
 * over_po          — cumulative billing exceeds the PO
 */

export type BillMatchStatus = "matched" | "awaiting_receipt" | "over_po";

export interface BillMatchInput {
  poTotal: bigint;
  receivedValue: bigint;
  billedOther: bigint;
  billSubtotal: bigint;
}

export interface BillMatchResult {
  status: BillMatchStatus;
  billedCumulative: bigint;
  /** > 0 when cumulative billing exceeds the PO. */
  overPoBy: bigint;
  /** > 0 when cumulative billing exceeds what was received. */
  aheadOfReceiptBy: bigint;
}

const ZERO = BigInt(0);
const max0 = (v: bigint) => (v > ZERO ? v : ZERO);

export function evaluateBillMatch(i: BillMatchInput): BillMatchResult {
  const billedCumulative = i.billedOther + i.billSubtotal;
  const overPoBy = max0(billedCumulative - i.poTotal);
  const aheadOfReceiptBy = max0(billedCumulative - i.receivedValue);
  const status: BillMatchStatus =
    overPoBy > ZERO ? "over_po" : aheadOfReceiptBy > ZERO ? "awaiting_receipt" : "matched";
  return { status, billedCumulative, overPoBy, aheadOfReceiptBy };
}

/** Received value of a PO from its lines. */
export function receivedValueOf(
  lines: ReadonlyArray<{ quantityDelivered: string | number | null; unitPriceOriginalMinor: bigint }>,
  po: { status: string; totalOriginalMinor: bigint },
): bigint {
  let v = ZERO;
  for (const l of lines) {
    const q = Number(l.quantityDelivered ?? 0);
    if (q > 0) v += BigInt(Math.round(q * Number(l.unitPriceOriginalMinor)));
  }
  // "Confirm receipt" on the PO marks it fully delivered without line
  // quantities — treat that as the whole order received.
  if (v === ZERO && po.status === "fully_delivered") return po.totalOriginalMinor;
  return v;
}

/** A bill can be paid without an override only when it is matched. */
export function paymentNeedsOverride(status: BillMatchStatus): boolean {
  return status !== "matched";
}

export const BILL_MATCH_LABEL: Record<BillMatchStatus, string> = {
  matched: "Matched to PO + receipt",
  awaiting_receipt: "Billed ahead of delivery",
  over_po: "Exceeds the purchase order",
};
