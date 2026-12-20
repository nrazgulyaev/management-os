/**
 * Unit board + offer link — pure logic (no DB / Next imports; unit-tested in
 * tests/unit-board-pure.test.ts).
 */

export const UNIT_SALE_STATUSES = [
  "available",
  "on_hold",
  "reserved",
  "under_contract",
  "sold",
  "not_released",
] as const;
export type UnitSaleStatus = (typeof UNIT_SALE_STATUSES)[number];

export const UNIT_SALE_STATUS_LABEL: Record<UnitSaleStatus, string> = {
  available: "Available",
  on_hold: "On hold",
  reserved: "Reserved",
  under_contract: "Under contract",
  sold: "Sold",
  not_released: "Not released",
};

/** Contract-group statuses that take a unit off the market. */
const CONTRACT_ACTIVE = new Set(["pending_signature", "partial_signed", "fully_signed", "in_payment"]);

/**
 * Status precedence: a real contract or reservation always wins over the
 * board's own controls (release / hold), so the board can never show a
 * reserved unit as available.
 */
export function deriveUnitSaleStatus(args: {
  contractStatus: string | null;
  reservationStatus: string | null;
  reservationExpiresAt: Date | string | null;
  releaseStatus: string | null;
  holdUntil: Date | string | null;
  now?: Date;
}): UnitSaleStatus {
  const now = args.now ?? new Date();
  if (args.contractStatus === "completed") return "sold";
  if (args.contractStatus && CONTRACT_ACTIVE.has(args.contractStatus)) return "under_contract";
  if (args.reservationStatus === "active") return "reserved";
  if (args.reservationStatus === "pending_payment") {
    const exp = args.reservationExpiresAt ? new Date(args.reservationExpiresAt) : null;
    if (!exp || exp > now) return "reserved";
  }
  if (args.releaseStatus === "not_released") return "not_released";
  if (args.holdUntil && new Date(args.holdUntil) > now) return "on_hold";
  return "available";
}

/** Units a seller may share an offer for. */
export function isOfferable(status: UnitSaleStatus): boolean {
  return status === "available" || status === "on_hold";
}

const TRIGGER_TEXT: Record<string, (v: number | null) => string> = {
  on_signing: () => "On signing",
  days_after_signing: (v) => `${v ?? 0} days after signing`,
  construction_progress_pct: (v) => `At ${v ?? 0}% construction`,
  days_after_previous: (v) => `${v ?? 0} days after the previous payment`,
  on_handover: () => "On handover",
  days_after_handover: (v) => `${v ?? 0} days after handover`,
  fixed_date_offset: (v) => `${v ?? 0} days after signing`,
};

export function describeTrigger(triggerType: string, triggerValue: number | string | null): string {
  const v = triggerValue == null ? null : Number(triggerValue);
  return (TRIGGER_TEXT[triggerType] ?? (() => triggerType.replace(/_/g, " ")))(v);
}

export interface SchemeMilestoneInput {
  sequence: number;
  name: string;
  triggerType: string;
  triggerValue: number | string | null;
  collectionPercent: number | string;
}

export interface InstalmentRow {
  sequence: number;
  name: string;
  when: string;
  percent: number;
  amountMinor: number;
}

/**
 * Split a price across a payment scheme. Amounts are rounded to whole minor
 * units and the last instalment absorbs the rounding so the rows always add
 * up to exactly `price × total%`.
 */
export function computeInstalments(
  priceMinor: number,
  milestones: SchemeMilestoneInput[],
): { rows: InstalmentRow[]; totalPercent: number; totalMinor: number } {
  const sorted = milestones.slice().sort((a, b) => a.sequence - b.sequence);
  const totalPercent = Math.round(sorted.reduce((s, m) => s + Number(m.collectionPercent), 0) * 10000) / 10000;
  const target = Math.round((priceMinor * totalPercent) / 100);
  let running = 0;
  const rows = sorted.map((m, i) => {
    const pct = Number(m.collectionPercent);
    const amount = i === sorted.length - 1 ? target - running : Math.round((priceMinor * pct) / 100);
    running += amount;
    return {
      sequence: m.sequence,
      name: m.name,
      when: describeTrigger(m.triggerType, m.triggerValue),
      percent: pct,
      amountMinor: amount,
    };
  });
  return { rows, totalPercent, totalMinor: running };
}

export function formatUsdMinor(minor: number | bigint | null | undefined): string {
  if (minor == null) return "—";
  const n = Number(minor) / 100;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

export const OFFER_VALIDITY_DAYS = [3, 7, 14, 30] as const;
