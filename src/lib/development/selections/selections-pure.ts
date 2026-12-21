/**
 * Buyer selections: pure rules (deadline / lock, applicability, totals, edit and review
 * transitions). No I/O. Money is BIGINT USD minor units (/100).
 */

export type SelectionStatus = "draft" | "submitted" | "approved" | "rejected";

/** Calendar date (yyyy-mm-dd) in Asia/Makassar (UTC+8, no DST) for an instant. */
export function todayWita(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** A category is locked once its deadline day (inclusive) has passed. No deadline = never auto-locked. */
export function isCategoryLocked(deadline: string | null | undefined, now: Date = new Date()): boolean {
  if (!deadline) return false;
  return todayWita(now) > deadline.slice(0, 10);
}

/** Whole days left until the deadline day ends (0 = last day); null = no deadline; negative = passed. */
export function daysUntilDeadline(deadline: string | null | undefined, now: Date = new Date()): number | null {
  if (!deadline) return null;
  const a = Date.parse(todayWita(now) + "T00:00:00Z");
  const b = Date.parse(deadline.slice(0, 10) + "T00:00:00Z");
  return Math.round((b - a) / 86_400_000);
}

/** Empty list = applies to every unit type. A unit with no type only sees "all types" options. */
export function optionAppliesToUnitType(optionUnitTypeIds: readonly string[], unitTypeId: string | null | undefined): boolean {
  if (optionUnitTypeIds.length === 0) return true;
  return !!unitTypeId && optionUnitTypeIds.includes(unitTypeId);
}

/** The buyer can change a choice only while it is draft/rejected/absent AND the category is open. */
export function buyerCanChange(status: SelectionStatus | null, locked: boolean): boolean {
  if (locked) return false;
  return status === null || status === "draft" || status === "rejected";
}

/** The buyer can submit a draft only while the category is open. */
export function buyerCanSubmit(status: SelectionStatus | null, locked: boolean): boolean {
  return !locked && status === "draft";
}

/** GP can review only submitted selections. */
export function canReview(status: SelectionStatus): boolean {
  return status === "submitted";
}

/** Sum of price deltas (bigint, exact) over the given statuses. */
export function sumUpgrades(
  rows: ReadonlyArray<{ status: SelectionStatus; priceDeltaUsdMinor: bigint }>,
  statuses: readonly SelectionStatus[] = ["draft", "submitted", "approved"],
): bigint {
  let t = 0n;
  for (const r of rows) if (statuses.includes(r.status)) t += r.priceDeltaUsdMinor;
  return t;
}

export function formatUsdMinor(minor: bigint): string {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}$${whole}${cents === "00" ? "" : "." + cents}`;
}

/** "Included" for 0, otherwise "+$1,200". */
export function formatDelta(minor: bigint): string {
  return minor === 0n ? "Included" : `+${formatUsdMinor(minor)}`;
}

/** Parse a dollar amount typed by a person ("1200", "1,200.50") into USD minor units; null if invalid/negative. */
export function parseUsdToMinor(input: string): bigint | null {
  const s = input.trim().replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return BigInt(w) * 100n + BigInt(f.padEnd(2, "0") || "0");
}

/** Inverse of parseUsdToMinor for form fields: 150000n -> "1500", 320050n -> "3200.50". */
export function usdMinorToInput(minor: bigint): string {
  const whole = (minor / 100n).toString();
  const cents = (minor % 100n).toString().padStart(2, "0");
  return cents === "00" ? whole : `${whole}.${cents}`;
}

export function isSafeImageUrl(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}
