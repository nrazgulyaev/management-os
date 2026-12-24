import "server-only";

/**
 * Everything staff see about the money of one direct booking. Org-scoped; the
 * page decides who may see it (`direct_booking.deposit.read`).
 */

import { and, desc, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { paymentRefunds } from "@/lib/db/schema/booking-payments";
import { directBookingRequests } from "@/lib/db/schema/direct-booking";
import { paymentIntents } from "@/lib/db/schema/payment-processors";
import { directBookingDeposits } from "@/lib/db/schema/payments";
import { providerCanRefund } from "./stay-payment-pure";
import { ATTENTION_HELP, methodName, moneyState, type AttentionReason, type Tone } from "./stay-money-pure";

export interface StayRefund {
  id: string;
  amountMinor: bigint;
  currency: string;
  chargeAmountMinor: bigint;
  chargeCurrency: string;
  method: string;
  status: string;
  reason: string;
  error: string | null;
  proofNote: string | null;
  createdAt: Date;
  second: boolean;
}

export interface StayMoney {
  depositId: string;
  depositCode: string;
  requestId: string | null;
  bookingId: string | null;
  state: { label: string; tone: Tone };
  attention: AttentionReason | null;
  currency: string;
  amountMinor: bigint;
  charge: { currency: string; amountMinor: bigint; fxRate: string | null } | null;
  method: string | null;
  paidAt: Date | null;
  refunds: StayRefund[];
  /** Of the payment that counts for the stay: not yet returned or on its way back. */
  remainingMinor: bigint;
  /** The provider can return the main payment; false = a person sends it. */
  providerReturns: boolean;
  /** A second payment for the same stay that nobody is returning yet. */
  extra: { intentId: string; amountMinor: bigint; currency: string; providerReturns: boolean } | null;
}

export async function getStayMoney(organizationId: string, of: { depositId: string } | { bookingId: string } | { requestId: string }): Promise<StayMoney | null> {
  const db = requireDb();
  const [found] = await db
    .select({ d: directBookingDeposits, bookingId: directBookingRequests.bookingId })
    .from(directBookingDeposits)
    .leftJoin(directBookingRequests, and(eq(directBookingRequests.id, directBookingDeposits.requestId), eq(directBookingRequests.organizationId, organizationId)))
    .where(
      and(
        eq(directBookingDeposits.organizationId, organizationId),
        "depositId" in of ? eq(directBookingDeposits.id, of.depositId) : "requestId" in of ? eq(directBookingDeposits.requestId, of.requestId) : eq(directBookingRequests.bookingId, of.bookingId),
      ),
    )
    // A booking paid once after a failed try: the paid row wins over the newer one.
    .orderBy(desc(directBookingDeposits.paidAt), desc(directBookingDeposits.createdAt))
    .limit(1);
  if (!found) return null;
  const d = found.d;
  const [intents, rows] = await Promise.all([
    db.select().from(paymentIntents).where(and(eq(paymentIntents.organizationId, organizationId), eq(paymentIntents.linkedDepositId, d.id))),
    db.select().from(paymentRefunds).where(and(eq(paymentRefunds.organizationId, organizationId), eq(paymentRefunds.depositId, d.id))).orderBy(desc(paymentRefunds.createdAt)),
  ]);
  const main = intents.find((i) => i.id === d.paymentIntentId) ?? null;
  const second = (intentId: string | null) => !!intentId && intentId !== d.paymentIntentId;
  const live = rows.filter((r) => r.status !== "failed" && !second(r.paymentIntentId));
  const onTheWay = live.reduce((s, r) => s + r.amountMinor, 0n);
  const returned = live.filter((r) => r.status === "succeeded").reduce((s, r) => s + r.amountMinor, 0n);
  const paid = d.status === "paid" || d.status === "manually_marked_paid";
  const x = intents.find((i) => i.id !== d.paymentIntentId && i.lifecycleState === "succeeded" && !rows.some((r) => r.paymentIntentId === i.id && r.status !== "failed"));
  return {
    depositId: d.id,
    depositCode: d.depositCode,
    requestId: d.requestId,
    bookingId: found.bookingId,
    state: moneyState({ status: d.status, attention: d.attention, returnedMinor: returned }),
    attention: d.attention && d.attention in ATTENTION_HELP ? (d.attention as AttentionReason) : null,
    currency: d.currency,
    amountMinor: d.amountMinor,
    charge: d.chargeAmountMinor !== null && d.chargeCurrency ? { currency: d.chargeCurrency, amountMinor: d.chargeAmountMinor, fxRate: d.chargeFxRate } : null,
    method: paid || d.status === "refunded" ? methodName(main?.paymentMethod ?? null, main?.paymentChannel ?? null, main ? "xendit" : d.providerKey) : null,
    paidAt: d.paidAt,
    refunds: rows.map((r) => ({
      id: r.id,
      amountMinor: r.amountMinor,
      currency: r.currency,
      chargeAmountMinor: r.chargeAmountMinor,
      chargeCurrency: r.chargeCurrency,
      method: r.method,
      status: r.status,
      reason: r.reason,
      error: r.error,
      proofNote: r.proofNote,
      createdAt: r.createdAt,
      second: second(r.paymentIntentId),
    })),
    remainingMinor: paid && d.amountMinor > onTheWay ? d.amountMinor - onTheWay : 0n,
    providerReturns: !!main?.externalPaymentId && providerCanRefund(main.paymentMethod, main.paymentChannel, d.paidAt),
    extra: x ? { intentId: x.id, amountMinor: x.amountMinor, currency: x.currency, providerReturns: !!x.externalPaymentId && providerCanRefund(x.paymentMethod, x.paymentChannel, x.completedAt) } : null,
  };
}
