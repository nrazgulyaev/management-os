/** Money rules of an online stay payment. No database. */

import type { StayPaymentState } from "./stay-payment-types";

export type ChargeRules = { chargeMode: string; depositPercent: number };

/** What the guest pays now, in the booking's currency. Never more than the total. */
export function dueNow(totalMinor: bigint, rules: ChargeRules): bigint {
  if (rules.chargeMode !== "deposit" || rules.depositPercent >= 100) return totalMinor;
  // Rounded up, so a deposit is never a unit short of its percent.
  const part = (totalMinor * BigInt(rules.depositPercent) + 99n) / 100n;
  return part > totalMinor ? totalMinor : part;
}

const RATE_SCALE = 1_000_000n;

/** "16250.5" → 16250500000n. Null for anything that is not a positive number. */
export function rateToScaled(rate: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d+))?$/.exec(rate.trim());
  if (!m) return null;
  const scaled = BigInt(m[1]) * RATE_SCALE + BigInt((m[2] ?? "").slice(0, 6).padEnd(6, "0"));
  return scaled > 0n ? scaled : null;
}

/**
 * The amount on the payment page: rupiah, whole, rounded up (payment pages do not
 * take part of a rupiah). Null when we have no honest way to turn it into rupiah.
 */
export function chargeInRupiah(amountMinor: bigint, currency: string, usdToIdr: string | null): { amountMinor: bigint; fxRate: string | null } | null {
  const whole = (minor: bigint) => ((minor + 99n) / 100n) * 100n;
  if (currency === "IDR") return { amountMinor: whole(amountMinor), fxRate: null };
  const scaled = currency === "USD" && usdToIdr ? rateToScaled(usdToIdr) : null;
  if (!scaled || !usdToIdr) return null;
  return { amountMinor: whole((amountMinor * scaled + RATE_SCALE - 1n) / RATE_SCALE), fxRate: usdToIdr };
}

/**
 * The part of a charge that goes back for a part of the price. The last refund takes
 * what is left, so all refunds together equal the charge exactly.
 */
export function refundCharge(a: { paidMinor: bigint; chargedMinor: bigint; refundedMinor: bigint; refundedChargeMinor: bigint; amountMinor: bigint }): bigint {
  if (a.refundedMinor + a.amountMinor >= a.paidMinor) return a.chargedMinor - a.refundedChargeMinor;
  return ((a.chargedMinor * a.amountMinor) / a.paidMinor / 100n) * 100n;
}

/**
 * Can the provider return money paid this way? Virtual accounts and shops cannot;
 * the documentation lists cards, QRIS and e-wallets with these limits in days.
 */
export function providerCanRefund(method: string | null, channel: string | null, paidAt: Date | null, now = new Date()): boolean {
  const m = (method ?? "").toUpperCase();
  const c = (channel ?? "").toUpperCase();
  if (/BANK_TRANSFER|VIRTUAL|RETAIL|OVER_THE_COUNTER/.test(m) || c === "ASTRAPAY") return false;
  const days = m.includes("CARD") ? 365 : m.startsWith("QR") || c === "QRIS" ? 7 : c === "DANA" ? 30 : m.includes("WALLET") ? 90 : 0;
  return days > 0 && paidAt !== null && now.getTime() - paidAt.getTime() < days * 86_400_000;
}

export function stayPaymentState(f: {
  online: boolean;
  hold: { status: string; expiresAt: Date };
  request: { status: string } | null;
  deposit: { status: string; attention: string | null } | null;
  bookingStatus: string | null;
  invoiceOpen: boolean;
  now?: Date;
}): StayPaymentState {
  const d = f.deposit;
  if (d?.status === "refunded") return "refunded";
  const paid = d?.status === "paid" || d?.status === "manually_marked_paid";
  if (f.bookingStatus === "cancelled" || f.bookingStatus === "no_show") return "cancelled";
  if (f.bookingStatus && f.bookingStatus !== "tentative" && f.bookingStatus !== "inquiry") return "confirmed";
  if (d?.attention || paid) return "paid_needs_person";
  if (f.bookingStatus) return "by_manager";
  if (["cancelled", "rejected"].includes(f.hold.status)) return "cancelled";
  if (f.hold.status !== "active" || f.hold.expiresAt <= (f.now ?? new Date())) return "expired";
  if (!f.request) return "details_needed";
  if (!f.online) return "by_manager";
  return f.invoiceOpen ? "waiting" : "ready_to_pay";
}
