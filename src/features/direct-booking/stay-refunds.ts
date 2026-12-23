import "server-only";

/**
 * Money back to a guest. Through the provider where it can do it; everything else is
 * an honest manual refund: a person sends the money and says so, and until then the
 * refund is not done. One row per refund; its id is the reference the provider gets,
 * so asking twice never pays twice.
 */

import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { bookingPayments } from "@/lib/db/schema/booking-detail";
import { paymentRefunds, type PaymentRefund } from "@/lib/db/schema/booking-payments";
import { directBookingRequests } from "@/lib/db/schema/direct-booking";
import { paymentIntents, paymentProcessorConnections } from "@/lib/db/schema/payment-processors";
import { directBookingDeposits } from "@/lib/db/schema/payments";
import { RefundRefusedError } from "@/lib/payment-processors/types";
import { recordAuditEvent } from "@/features/audit/services";
import { queueNotification } from "@/features/notifications/services";
import { minorToNumeric } from "./convert";
import { appendDepositEvent } from "./deposits";
import { syncGuestStatusForChain } from "./guest-status-lifecycle";
import { providerCanRefund, refundCharge } from "./stay-payment-pure";
import { xenditOf } from "./stay-payments";

export type RefundOutcome = { ok: true; refundId: string; status: PaymentRefund["status"] } | { ok: false; error: string };
const no = (error: string): RefundOutcome => ({ ok: false, error });

/** Refunds of the payment that counts for the stay, not of a second one. */
const ofMain = (intentId: string | null) => (intentId ? eq(paymentRefunds.paymentIntentId, intentId) : isNull(paymentRefunds.paymentIntentId));

const mine = (org: string, id: string) => and(eq(paymentRefunds.id, id), eq(paymentRefunds.organizationId, org));

export async function requestRefund(input: { organizationId: string; depositId: string; amountMinor: bigint; reason: string; actorUserId: string | null; /** A second payment for the same stay: returned whole, the stay itself stays paid. */ extraIntentId?: string }): Promise<RefundOutcome> {
  const org = input.organizationId;
  const reason = input.reason.trim();
  if (input.amountMinor <= 0n) return no("Enter an amount above zero.");
  if (reason.length < 3) return no("Say why the money goes back.");
  const made = await requireDb().transaction(async (tx) => {
    // The row lock makes two refunds of one payment wait for each other.
    const [d] = await tx.select().from(directBookingDeposits).where(and(eq(directBookingDeposits.id, input.depositId), eq(directBookingDeposits.organizationId, org))).limit(1).for("update");
    if (!d) return "Payment not found.";
    if (input.extraIntentId && input.extraIntentId !== d.paymentIntentId) {
      const [x] = await tx.select().from(paymentIntents).where(and(eq(paymentIntents.id, input.extraIntentId), eq(paymentIntents.organizationId, org), eq(paymentIntents.linkedDepositId, d.id), eq(paymentIntents.lifecycleState, "succeeded"))).limit(1);
      if (!x) return "This second payment was not found or is already returned.";
      const [again] = await tx.select({ id: paymentRefunds.id }).from(paymentRefunds).where(and(eq(paymentRefunds.paymentIntentId, x.id), eq(paymentRefunds.organizationId, org), ne(paymentRefunds.status, "failed"))).limit(1);
      if (again) return "This second payment is already being returned.";
      const byProvider = !!x.externalPaymentId && providerCanRefund(x.paymentMethod, x.paymentChannel, x.completedAt);
      const [row] = await tx.insert(paymentRefunds).values({ organizationId: org, depositId: d.id, paymentIntentId: x.id, amountMinor: x.amountMinor, currency: x.currency, chargeAmountMinor: x.amountMinor, chargeCurrency: x.currency, method: byProvider ? "provider" : "manual", status: byProvider ? "sending" : "by_hand", reason, requestedBy: input.actorUserId }).returning();
      return row;
    }
    if (!["paid", "manually_marked_paid"].includes(d.status)) return d.status === "refunded" ? "This payment was already returned in full." : "Nothing was paid, so there is nothing to return.";
    const [sum] = await tx
      .select({ paid: sql<string>`coalesce(sum(${paymentRefunds.amountMinor}), 0)::text`, charge: sql<string>`coalesce(sum(${paymentRefunds.chargeAmountMinor}), 0)::text` })
      .from(paymentRefunds)
      .where(and(eq(paymentRefunds.depositId, d.id), eq(paymentRefunds.organizationId, org), ne(paymentRefunds.status, "failed"), ofMain(d.paymentIntentId)));
    const refundedMinor = BigInt(sum.paid);
    if (refundedMinor + input.amountMinor > d.amountMinor) return `Up to ${minorToNumeric(d.amountMinor - refundedMinor)} ${d.currency} can still be returned.`;
    const chargedMinor = d.chargeAmountMinor ?? d.amountMinor;
    const chargeAmountMinor = refundCharge({ paidMinor: d.amountMinor, chargedMinor, refundedMinor, refundedChargeMinor: BigInt(sum.charge), amountMinor: input.amountMinor });
    if (chargeAmountMinor <= 0n) return "This amount is too small to return.";
    const [intent] = d.paymentIntentId ? await tx.select().from(paymentIntents).where(and(eq(paymentIntents.id, d.paymentIntentId), eq(paymentIntents.organizationId, org))).limit(1) : [];
    const byProvider = !!intent?.externalPaymentId && providerCanRefund(intent.paymentMethod, intent.paymentChannel, d.paidAt);
    const [req] = d.requestId ? await tx.select({ bookingId: directBookingRequests.bookingId }).from(directBookingRequests).where(eq(directBookingRequests.id, d.requestId)).limit(1) : [];
    const [row] = await tx
      .insert(paymentRefunds)
      .values({
        organizationId: org,
        depositId: d.id,
        paymentIntentId: intent?.id ?? null,
        bookingId: req?.bookingId ?? null,
        amountMinor: input.amountMinor,
        currency: d.currency,
        chargeAmountMinor,
        chargeCurrency: d.chargeCurrency ?? d.currency,
        method: byProvider ? "provider" : "manual",
        status: byProvider ? "sending" : "by_hand",
        reason,
        requestedBy: input.actorUserId,
      })
      .returning();
    return row;
  });
  if (typeof made === "string") return no(made);
  await recordAuditEvent({ organizationId: org, actorUserId: input.actorUserId, action: "payments.refund.request", entityType: "payment_refund", entityId: made.id, after: { depositId: made.depositId, amountMinor: made.amountMinor, currency: made.currency, chargeAmountMinor: made.chargeAmountMinor, method: made.method, reason } });
  if (made.method === "manual") return { ok: true, refundId: made.id, status: "by_hand" };
  return sendRefund(org, made.id);
}

/** Ask the provider. Also the "ask again" button for a refund whose answer never came. */
export async function sendRefund(org: string, refundId: string): Promise<RefundOutcome> {
  const db = requireDb();
  const [f] = await db
    .select({ refund: paymentRefunds, intent: paymentIntents, connection: paymentProcessorConnections })
    .from(paymentRefunds)
    .innerJoin(paymentIntents, eq(paymentIntents.id, paymentRefunds.paymentIntentId))
    .innerJoin(paymentProcessorConnections, eq(paymentProcessorConnections.id, paymentIntents.processorConnectionId))
    .where(mine(org, refundId))
    .limit(1);
  if (!f) return no("Refund not found.");
  if (f.refund.status !== "sending") return { ok: true, refundId, status: f.refund.status };
  const provider = xenditOf(f.connection);
  const byHand = async (why: string): Promise<RefundOutcome> => {
    await db.update(paymentRefunds).set({ method: "manual", status: "by_hand", error: why }).where(and(mine(org, refundId), eq(paymentRefunds.status, "sending")));
    return { ok: true, refundId, status: "by_hand" };
  };
  if (!provider) return byHand("The payment account is not connected.");
  try {
    const r = await provider.refund({
      externalIntentId: f.intent.externalIntentId,
      externalPaymentId: f.intent.externalPaymentId ?? undefined,
      referenceId: refundId,
      amountMinor: f.refund.chargeAmountMinor,
    });
    if (r.status === "SUCCEEDED") return (await completeRefund(org, refundId, { externalRefundId: r.externalRefundId })) ?? no("Refund not found.");
    if (r.status === "FAILED") return byHand("The provider could not return the money. Send it by hand.");
    await db.update(paymentRefunds).set({ status: "processing", externalRefundId: r.externalRefundId || null, error: null }).where(and(mine(org, refundId), eq(paymentRefunds.status, "sending")));
    return { ok: true, refundId, status: "processing" };
  } catch (e) {
    if (e instanceof RefundRefusedError) return byHand(`The provider refused: ${e.message}`.slice(0, 300));
    // The request may have arrived. The same reference asked again cannot return the money twice.
    await db.update(paymentRefunds).set({ error: "No answer from the provider yet. Ask again in a few minutes." }).where(and(mine(org, refundId), eq(paymentRefunds.status, "sending")));
    return { ok: true, refundId, status: "sending" };
  }
}

/** The money is back with the guest: said by the provider, or by the person who sent it. */
export async function completeRefund(org: string, refundId: string, by: { externalRefundId?: string } | { actorUserId: string | null; proofNote: string }): Promise<RefundOutcome | null> {
  const hand = "proofNote" in by;
  if (hand && by.proofNote.trim().length < 3) return no("Say how the money was sent: bank, date or transfer number.");
  const done = await requireDb().transaction(async (tx) => {
    const now = new Date();
    const [r] = await tx
      .update(paymentRefunds)
      .set({
        status: "succeeded",
        completedAt: now,
        error: null,
        ...(hand ? { completedBy: by.actorUserId, proofNote: by.proofNote.trim() } : by.externalRefundId ? { externalRefundId: by.externalRefundId } : {}),
      })
      .where(and(mine(org, refundId), hand ? eq(paymentRefunds.status, "by_hand") : inArray(paymentRefunds.status, ["sending", "processing", "by_hand"])))
      .returning();
    if (!r) return null;
    // A minus row: what the booking still has received is the sum of its rows.
    const [d] = await tx.select({ amountMinor: directBookingDeposits.amountMinor, paymentIntentId: directBookingDeposits.paymentIntentId }).from(directBookingDeposits).where(and(eq(directBookingDeposits.id, r.depositId), eq(directBookingDeposits.organizationId, org))).for("update");
    const deposit = and(eq(directBookingDeposits.id, r.depositId), eq(directBookingDeposits.organizationId, org));
    if (r.paymentIntentId && r.paymentIntentId !== d.paymentIntentId) {
      await tx.update(paymentIntents).set({ lifecycleState: "refunded", refundAmountMinor: r.chargeAmountMinor, refundReason: r.reason, updatedAt: now }).where(and(eq(paymentIntents.id, r.paymentIntentId), eq(paymentIntents.organizationId, org)));
      await tx.update(directBookingDeposits).set({ attention: null, updatedAt: now }).where(and(deposit, eq(directBookingDeposits.attention, "paid_twice")));
      return r;
    }
    if (r.bookingId) {
      await tx.insert(bookingPayments).values({
        bookingId: r.bookingId,
        organizationId: org,
        provider: r.method === "provider" ? "xendit" : "manual",
        providerPaymentId: `refund:${r.id}`,
        method: "refund",
        amount: minorToNumeric(-r.amountMinor),
        currency: r.currency,
        status: "captured",
        capturedAt: now,
        receivedAt: now,
        captureNote: `Returned to the guest: ${r.reason}`,
      });
    }
    const [sum] = await tx
      .select({ back: sql<string>`coalesce(sum(${paymentRefunds.amountMinor}), 0)::text`, charge: sql<string>`coalesce(sum(${paymentRefunds.chargeAmountMinor}), 0)::text` })
      .from(paymentRefunds)
      .where(and(eq(paymentRefunds.depositId, r.depositId), eq(paymentRefunds.organizationId, org), eq(paymentRefunds.status, "succeeded"), ofMain(d.paymentIntentId)));
    const all = BigInt(sum.back) >= d.amountMinor;
    if (all) await tx.update(directBookingDeposits).set({ status: "refunded", refundedAt: now, attention: null, updatedAt: now }).where(deposit);
    if (r.paymentIntentId) {
      await tx.update(paymentIntents).set({ refundAmountMinor: BigInt(sum.charge), refundReason: r.reason, ...(all ? { lifecycleState: "refunded" } : {}), updatedAt: now }).where(and(eq(paymentIntents.id, r.paymentIntentId), eq(paymentIntents.organizationId, org)));
    }
    return r;
  });
  if (!done) {
    const [r] = await requireDb().select({ status: paymentRefunds.status }).from(paymentRefunds).where(mine(org, refundId)).limit(1);
    if (!r) return null;
    return r.status === "succeeded" ? { ok: true, refundId, status: r.status } : no("This refund is not waiting for that.");
  }
  await appendDepositEvent({ depositId: done.depositId, organizationId: org, eventType: "refunded", actorType: hand ? "internal" : "provider", actorUserId: hand ? by.actorUserId : null, message: `Returned ${minorToNumeric(done.amountMinor)} ${done.currency}` });
  await recordAuditEvent({ organizationId: org, actorUserId: hand ? by.actorUserId : null, action: "payments.refund.complete", entityType: "payment_refund", entityId: refundId, after: { method: done.method, amountMinor: done.amountMinor, currency: done.currency } });
  await syncGuestStatusForChain({ depositId: done.depositId }).catch(() => undefined);
  return { ok: true, refundId, status: "succeeded" };
}

/** The provider said later that it could not do it: the money is still owed, a person sends it. */
export async function refundFailedAtProvider(org: string, refundId: string, code: string | null): Promise<void> {
  const [r] = await requireDb()
    .update(paymentRefunds)
    .set({ method: "manual", status: "by_hand", error: `The provider could not return the money${code ? ` (${code})` : ""}. Send it by hand.` })
    .where(and(mine(org, refundId), inArray(paymentRefunds.status, ["sending", "processing"])))
    .returning();
  if (!r) return;
  await queueNotification({
    recipientType: "role",
    organizationId: org,
    channel: "in_app",
    templateKey: "direct_booking.refund_by_hand",
    title: "A refund needs you",
    body: `The provider could not return ${minorToNumeric(r.chargeAmountMinor)} ${r.chargeCurrency}. Send it to the guest by hand.`,
    dedupeKey: `refund-by-hand:${refundId}`,
    payload: { depositId: r.depositId, role: "finance_manager" },
    priority: "high",
  });
  await recordAuditEvent({ organizationId: org, actorUserId: null, action: "payments.refund.provider_failed", entityType: "payment_refund", entityId: refundId, after: { code } });
}

/** A refund entered by mistake and not sent yet. */
export async function dropRefund(org: string, refundId: string, actorUserId: string | null): Promise<RefundOutcome> {
  const [r] = await requireDb().update(paymentRefunds).set({ status: "failed", error: "Withdrawn before it was sent.", completedAt: new Date(), completedBy: actorUserId }).where(and(mine(org, refundId), eq(paymentRefunds.status, "by_hand"))).returning({ id: paymentRefunds.id });
  if (!r) return no("Only a refund that waits to be sent by hand can be withdrawn.");
  await recordAuditEvent({ organizationId: org, actorUserId, action: "payments.refund.withdraw", entityType: "payment_refund", entityId: refundId });
  return { ok: true, refundId, status: "failed" };
}
