import "server-only";

/**
 * A guest pays for a held stay by a payment page. The booking is confirmed only by
 * the provider's verified webhook: coming back to our page proves nothing.
 * No session here: callers hold a hold token or a verified webhook.
 */

import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, notInArray, sql } from "drizzle-orm";
import { getDb, requireDb } from "@/lib/db/client";
import { orgBookingPayments } from "@/lib/db/schema/booking-payments";
import { bookings } from "@/lib/db/schema/bookings";
import { directBookingHolds, directBookingRequests, type DirectBookingHold } from "@/lib/db/schema/direct-booking";
import { paymentIntents, paymentProcessorConnections } from "@/lib/db/schema/payment-processors";
import { directBookingDeposits } from "@/lib/db/schema/payments";
import { villas } from "@/lib/db/schema/projects";
import { openCredentials } from "@/lib/secure-connection-credentials";
import { selectPaymentProvider } from "@/lib/payment-processors/select-provider";
import type { PaymentCredentials, PaymentProviderInterface } from "@/lib/payment-processors/types";
import { recordAuditEvent } from "@/features/audit/services";
import { assertHoldDatesStillAvailable } from "./availability";
import { askPlatformsNow } from "@/features/integrations/calendar-sync/fresh";
import { withVillaLock } from "@/features/availability/occupancy";
import { getFxRate } from "@/features/integrations/fx-service";
import { queueNotification } from "@/features/notifications/services";
import { getWorkTools } from "@/features/workspace/tools";
import { convertRequestToBooking } from "./convert";
import { appendDepositEvent, getDepositForRequest } from "./deposits";
import { syncGuestStatusForChain } from "./guest-status-lifecycle";
import { getHoldByTokenHash } from "./services";
import { mailStayConfirmed } from "./stay-confirmation-mail";
import { chargeInRupiah, dueNow, stayPaymentState } from "./stay-payment-pure";
import type { StartStayPayment, StayPaymentView } from "./stay-payment-types";
import { hashHoldToken } from "./token";

type IntentRow = typeof paymentIntents.$inferSelect;
type Connection = typeof paymentProcessorConnections.$inferSelect;

const OPEN = ["created", "processing", "requires_action"];
const PAID = ["paid", "manually_marked_paid"];
/** The hold outlives the payment page by this much: a payment made in its last minute still has to reach us. */
const GRACE_MINUTES = 15;
/** Each new page holds the nights again, so there is a limit. */
const MAX_PAGES = 5;

const DEFAULTS = { chargeMode: "full", depositPercent: 30, paymentWindowMinutes: 60, usdToIdr: null as string | null };

export async function bookingPaymentSettings(organizationId: string): Promise<typeof DEFAULTS> {
  const [row] = await requireDb().select().from(orgBookingPayments).where(eq(orgBookingPayments.organizationId, organizationId)).limit(1);
  return row ?? DEFAULTS;
}

/** The company's tested Xendit account, or null. */
export async function xenditConnection(organizationId: string): Promise<Connection | null> {
  const [row] = await requireDb()
    .select()
    .from(paymentProcessorConnections)
    .where(and(eq(paymentProcessorConnections.organizationId, organizationId), eq(paymentProcessorConnections.provider, "xendit"), eq(paymentProcessorConnections.status, "active")))
    .limit(1);
  return row ?? null;
}

export function xenditOf(connection: Connection): PaymentProviderInterface | null {
  let creds: PaymentCredentials | null = null;
  try {
    creds = openCredentials<PaymentCredentials>(connection.credentials);
  } catch {
    // The stored keys no longer open: guests go to a manager instead of an error page.
    console.error("[stay-payment] the stored payment keys cannot be read; enter them again", { connectionId: connection.id });
  }
  return creds?.provider === "xendit" ? selectPaymentProvider("xendit", creds) : null;
}

/** Rupiah for a dollar: the company's own, else today's. A made-up fallback rate is not good enough to charge a card. */
async function usdRate(typed: string | null): Promise<string | null> {
  if (typed) return typed;
  const r = await getFxRate("USD", "IDR").catch(() => null);
  return r && r.source !== "pinned_fallback" ? String(r.rate) : null;
}

/** What to charge now for a stay of this company, or null when a guest cannot pay online. */
export async function onlineCharge(organizationId: string, totalMinor: bigint, currency: string) {
  if (!(await getWorkTools(organizationId)).onlinePayments) return null;
  const [connection, settings] = await Promise.all([xenditConnection(organizationId), bookingPaymentSettings(organizationId)]);
  if (!connection || totalMinor <= 0n || !xenditOf(connection)) return null;
  const nowMinor = dueNow(totalMinor, settings);
  const charge = chargeInRupiah(nowMinor, currency, currency === "USD" ? await usdRate(settings.usdToIdr) : null);
  return charge ? { connection, settings, dueNowMinor: nowMinor, charge } : null;
}

const invoiceOf = (i: IntentRow) => {
  const raw = (i.rawPayload ?? {}) as Record<string, unknown>;
  const url = typeof raw.invoice_url === "string" ? raw.invoice_url : null;
  const until = typeof raw.expiry_date === "string" ? Date.parse(raw.expiry_date) : NaN;
  return url && until > Date.now() ? { url, until: new Date(until) } : null;
};

async function intentsOf(organizationId: string, depositId: string) {
  return requireDb()
    .select()
    .from(paymentIntents)
    .where(and(eq(paymentIntents.organizationId, organizationId), eq(paymentIntents.linkedDepositId, depositId)))
    .orderBy(desc(paymentIntents.createdAt));
}

const requestOfHold = async (hold: DirectBookingHold) =>
  (
    await requireDb()
      .select()
      .from(directBookingRequests)
      .where(eq(directBookingRequests.holdId, hold.id))
      .orderBy(desc(directBookingRequests.createdAt))
      .limit(1)
  )[0] ?? null;

// ── what the guest sees ──────────────────────────────────────────────────────

export async function getStayPayment(token: string): Promise<StayPaymentView | null> {
  const db = getDb();
  if (!db) return null;
  const hold = await getHoldByTokenHash(hashHoldToken(token));
  if (!hold) return null;
  const request = await requestOfHold(hold);
  const [[villa], deposit, online] = await Promise.all([
    db.select({ name: villas.name, code: villas.unitCode }).from(villas).where(eq(villas.id, hold.villaId)).limit(1),
    request ? getDepositForRequest(request.id) : null,
    hold.organizationId ? onlineCharge(hold.organizationId, hold.totalMinor, hold.currency) : null,
  ]);
  const [booking] = request?.bookingId
    ? await db.select({ code: bookings.bookingCode, status: bookings.status }).from(bookings).where(eq(bookings.id, request.bookingId)).limit(1)
    : [];
  const open = deposit && hold.organizationId ? ((await intentsOf(hold.organizationId, deposit.id)).filter((i) => OPEN.includes(i.lifecycleState)).map(invoiceOf).find(Boolean) ?? null) : null;
  const fixed = deposit?.chargeAmountMinor != null && (open || PAID.includes(deposit.status) || deposit.status === "refunded");
  const nowMinor = fixed ? deposit.amountMinor : (online?.dueNowMinor ?? hold.totalMinor);
  const state = stayPaymentState({
    online: online !== null || open !== null,
    hold,
    request,
    deposit,
    bookingStatus: booking?.status ?? null,
    invoiceOpen: open !== null,
  });
  return {
    state,
    villaId: hold.villaId,
    villaName: villa?.name ?? villa?.code ?? "Villa",
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
    nights: hold.nights,
    guests: hold.guestCount,
    currency: hold.currency,
    totalMinor: hold.totalMinor.toString(),
    dueNowMinor: nowMinor.toString(),
    laterMinor: (hold.totalMinor - nowMinor).toString(),
    charge: fixed
      ? { currency: deposit.chargeCurrency ?? "IDR", amountMinor: deposit.chargeAmountMinor!.toString(), fxRate: deposit.chargeFxRate }
      : online
        ? { currency: "IDR", amountMinor: online.charge.amountMinor.toString(), fxRate: online.charge.fxRate }
        : null,
    checkoutUrl: state === "waiting" ? (open?.url ?? null) : null,
    payUntil: state === "waiting" ? (open?.until.toISOString() ?? null) : state === "ready_to_pay" || state === "details_needed" ? hold.expiresAt.toISOString() : null,
    paidMinor: deposit && PAID.includes(deposit.status) ? deposit.amountMinor.toString() : null,
    bookingCode: booking?.code ?? null,
  };
}

// ── open the payment page ────────────────────────────────────────────────────

const refuse = (error: string): StartStayPayment => ({ ok: false, error });

export async function startStayPayment(input: { token: string; returnUrl: string; lang?: string }): Promise<StartStayPayment> {
  const db = requireDb();
  const hold = await getHoldByTokenHash(hashHoldToken(input.token));
  if (!hold?.organizationId) return refuse("This booking link does not work.");
  const org = hold.organizationId;
  const request = await requestOfHold(hold);
  if (!request) return refuse("Send your details first.");
  if (!["submitted", "under_review", "approved"].includes(request.status)) return refuse("This booking can no longer be paid here.");
  const online = await onlineCharge(org, hold.totalMinor, hold.currency);
  if (!online) return refuse("Online payment is not available for this stay. The team will contact you.");
  const provider = xenditOf(online.connection);
  if (!provider) return refuse("Online payment is not available for this stay. The team will contact you.");
  const deposit = await getDepositForRequest(request.id);
  if (!deposit) return refuse("The payment could not be prepared. Contact the team.");
  if (PAID.includes(deposit.status)) return refuse("This stay is already paid.");

  const windowMs = online.settings.paymentWindowMinutes * 60_000;
  const externalRef = `apsi_${randomUUID()}`;
  await askPlatformsNow(hold.villaId);
  // Two taps, two tabs: one of them makes the page, the other gets the same one.
  const claim = await withVillaLock(hold.villaId, async (tx): Promise<{ url: string } | { error: string } | { intentId: string }> => {
    const now = new Date();
    const pages = await tx.select().from(paymentIntents).where(and(eq(paymentIntents.organizationId, org), eq(paymentIntents.linkedDepositId, deposit.id))).orderBy(desc(paymentIntents.createdAt));
    if (pages.some((p) => p.lifecycleState === "succeeded")) return { error: "This stay is already paid." };
    for (const p of pages.filter((x) => OPEN.includes(x.lifecycleState))) {
      const open = invoiceOf(p);
      if (open) return { url: open.url };
      if (p.externalStatus === "PENDING_CREATE" && now.getTime() - p.createdAt.getTime() < 45_000) return { error: "The payment page is opening. Try again in a moment." };
    }
    if (pages.filter((p) => p.externalStatus !== "CREATE_FAILED").length >= MAX_PAGES) return { error: "The payment page was opened too many times. Choose your dates again." };
    // Taking money for nights a platform has sold in the meantime means a refund and an angry guest.
    const free = await assertHoldDatesStillAvailable(hold.villaId, hold.checkIn, hold.checkOut, hold.id, undefined, tx);
    if (!free.available) return { error: "These nights were just booked elsewhere. Nothing was charged. Choose other dates." };
    // The nights are ours only while the hold is alive; then it lives as long as the page.
    const [held] = await tx
      .update(directBookingHolds)
      .set({ expiresAt: new Date(now.getTime() + windowMs + GRACE_MINUTES * 60_000), updatedAt: now })
      .where(and(eq(directBookingHolds.id, hold.id), eq(directBookingHolds.status, "active"), gt(directBookingHolds.expiresAt, now)))
      .returning({ expiresAt: directBookingHolds.expiresAt });
    if (!held) return { error: "The hold on these nights has ended. Choose your dates again." };
    const [d] = await tx
      .update(directBookingDeposits)
      .set({
        status: "requires_action",
        providerKey: "xendit",
        amountMinor: online.dueNowMinor,
        currency: hold.currency,
        balanceDueMinor: hold.totalMinor - online.dueNowMinor,
        chargeCurrency: "IDR",
        chargeAmountMinor: online.charge.amountMinor,
        chargeFxRate: online.charge.fxRate,
        expiresAt: held.expiresAt,
        updatedAt: now,
      })
      .where(and(eq(directBookingDeposits.id, deposit.id), notInArray(directBookingDeposits.status, [...PAID, "refunded"])))
      .returning({ id: directBookingDeposits.id });
    if (!d) return { error: "This stay is already paid." };
    // Written before the provider is asked: its answer may be lost, its webhook will not be.
    const [i] = await tx
      .insert(paymentIntents)
      .values({
        organizationId: org,
        processorConnectionId: online.connection.id,
        externalIntentId: externalRef,
        externalStatus: "PENDING_CREATE",
        amountMinor: online.charge.amountMinor,
        currency: "IDR",
        purpose: "reservation_deposit",
        linkedDepositId: deposit.id,
        lifecycleState: "created",
        rawPayload: { pending: true, external_id: externalRef } as never,
      })
      .returning({ id: paymentIntents.id });
    return { intentId: i.id };
  });
  if ("url" in claim) return { ok: true, checkoutUrl: claim.url };
  if ("error" in claim) return refuse(claim.error);

  const mine = and(eq(paymentIntents.id, claim.intentId), eq(paymentIntents.organizationId, org));
  try {
    const page = await provider.createPaymentIntent({
      amountMinor: online.charge.amountMinor,
      currency: "IDR",
      purpose: "reservation_deposit",
      customerEmail: request.guestEmail,
      description: `Stay ${hold.checkIn} to ${hold.checkOut}, ${request.requestCode}`,
      metadata: { externalRef },
      successUrl: input.returnUrl,
      cancelUrl: input.returnUrl,
      expiresInSeconds: Math.round(windowMs / 1000),
    });
    if (!page.paymentUrl || !page.externalIntentId) throw new Error("no payment page in the answer");
    const raw = page.rawPayload as Record<string, unknown>;
    await db
      .update(paymentIntents)
      .set({
        externalIntentId: page.externalIntentId,
        externalStatus: page.status,
        // The webhook is compared with what WE asked for, so the amount stays ours.
        rawPayload: { ...raw, expiry_date: raw.expiry_date ?? new Date(Date.now() + windowMs).toISOString() } as never,
        updatedAt: new Date(),
      })
      .where(and(mine, inArray(paymentIntents.lifecycleState, OPEN)));
    await appendDepositEvent({ depositId: deposit.id, organizationId: org, eventType: "session_created", actorType: "guest", message: "Payment page opened", metadataJson: { intentId: claim.intentId, lang: input.lang ?? null } });
    await recordAuditEvent({ organizationId: org, actorUserId: null, action: "payments.stay_checkout.created", entityType: "direct_booking_deposit", entityId: deposit.id, after: { intentId: claim.intentId, chargeMinor: online.charge.amountMinor, fxRate: online.charge.fxRate, amountMinor: online.dueNowMinor, currency: hold.currency } });
    await syncGuestStatusForChain({ depositId: deposit.id, token: input.token }).catch(() => undefined);
    return { ok: true, checkoutUrl: page.paymentUrl };
  } catch (e) {
    console.warn("[stay-payment] payment page was not created", { depositId: deposit.id, error: e instanceof Error ? e.message.slice(0, 60) : "error" });
    await db.update(paymentIntents).set({ lifecycleState: "failed", externalStatus: "CREATE_FAILED", updatedAt: new Date() }).where(and(mine, eq(paymentIntents.lifecycleState, "created")));
    return refuse("The payment page did not open. Try again in a minute; your dates are still held.");
  }
}

/** The stay was cancelled, declined or paid another way: its payment page must stop taking money. */
export async function closeOpenInvoices(organizationId: string | null, of: { holdId: string } | { depositId: string }): Promise<void> {
  const db = getDb();
  if (!db || !organizationId) return;
  const rows = await db
    .select({ intent: paymentIntents, connection: paymentProcessorConnections })
    .from(paymentIntents)
    .innerJoin(directBookingDeposits, eq(directBookingDeposits.id, paymentIntents.linkedDepositId))
    .innerJoin(paymentProcessorConnections, eq(paymentProcessorConnections.id, paymentIntents.processorConnectionId))
    .where(
      and(
        eq(paymentIntents.organizationId, organizationId),
        inArray(paymentIntents.lifecycleState, OPEN),
        "holdId" in of ? eq(directBookingDeposits.holdId, of.holdId) : eq(directBookingDeposits.id, of.depositId),
      ),
    );
  for (const { intent, connection } of rows) {
    // Not closed there = still payable. A payment that comes anyway goes to a person.
    const closed = await xenditOf(connection)?.cancelPaymentIntent(intent.externalIntentId).catch(() => null);
    if (closed?.success) {
      await db.update(paymentIntents).set({ lifecycleState: "cancelled", cancelledAt: new Date(), updatedAt: new Date() }).where(and(eq(paymentIntents.id, intent.id), eq(paymentIntents.organizationId, organizationId), inArray(paymentIntents.lifecycleState, OPEN)));
    }
  }
}

// ── the money arrived ────────────────────────────────────────────────────────

export type StayAttention = "dates_taken" | "not_bookable" | "paid_twice";
const ATTENTION_TEXT: Record<StayAttention, string> = {
  dates_taken: "The guest paid, but the nights are taken. Offer another villa or return the money.",
  not_bookable: "The guest paid for a stay that was cancelled or declined. Book it by hand or return the money.",
  paid_twice: "The guest paid twice for one stay. Return the second payment.",
};

/**
 * Called only after the webhook's token, amount and currency were checked. Safe to
 * repeat: a second call finds the paid deposit and the existing booking.
 */
export async function settleStayPayment(intent: IntentRow): Promise<{ ok: boolean; bookingId?: string; attention?: StayAttention }> {
  const db = requireDb();
  const org = intent.organizationId;
  if (!intent.linkedDepositId) return { ok: true };
  const mine = and(eq(directBookingDeposits.id, intent.linkedDepositId), eq(directBookingDeposits.organizationId, org));
  const now = new Date();
  const [claimed] = await db
    .update(directBookingDeposits)
    .set({ status: "paid", paidAt: now, paymentIntentId: intent.id, providerPaymentId: intent.externalPaymentId ?? intent.externalIntentId, updatedAt: now })
    .where(and(mine, notInArray(directBookingDeposits.status, [...PAID, "refunded"])))
    .returning();
  const deposit = claimed ?? (await db.select().from(directBookingDeposits).where(mine).limit(1))[0];
  if (!deposit) return { ok: false };

  const needPerson = async (attention: StayAttention) => {
    await db.update(directBookingDeposits).set({ attention, updatedAt: new Date() }).where(mine);
    await queueNotification({
      recipientType: "role",
      organizationId: org,
      channel: "in_app",
      templateKey: "direct_booking.payment_needs_person",
      title: `Payment ${deposit.depositCode} needs you`,
      body: ATTENTION_TEXT[attention],
      dedupeKey: `stay-payment-${attention}:${intent.id}`,
      payload: { depositId: deposit.id, role: "booking_manager" },
      priority: "high",
    });
    await recordAuditEvent({ organizationId: org, actorUserId: null, action: "payments.stay.needs_person", entityType: "direct_booking_deposit", entityId: deposit.id, after: { attention, intentId: intent.id } });
    await syncGuestStatusForChain({ depositId: deposit.id }).catch(() => undefined);
    return { ok: true, attention };
  };

  if (claimed) {
    await appendDepositEvent({ depositId: deposit.id, organizationId: org, eventType: "paid", actorType: "provider", message: "Payment confirmed by the provider", metadataJson: { intentId: intent.id } });
  } else if (deposit.paymentIntentId !== intent.id) {
    // Paid by hand or by another page before this money came.
    return deposit.attention === "paid_twice" ? { ok: true, attention: "paid_twice" } : needPerson("paid_twice");
  } else if (deposit.status === "refunded" || deposit.attention) {
    return { ok: true };
  }

  if (!deposit.requestId) return needPerson("not_bookable");
  const done = await convertRequestToBooking({
    organizationId: org,
    requestId: deposit.requestId,
    finalStatus: "confirmed",
    actorUserId: null,
    payment: {
      provider: "xendit",
      providerPaymentId: intent.externalPaymentId ?? intent.externalIntentId,
      method: intent.paymentChannel ?? intent.paymentMethod,
      amountMinor: deposit.amountMinor,
      currency: deposit.currency,
      receivedAt: deposit.paidAt ?? now,
      note: "Paid online",
    },
    audit: { via: "online_payment", depositId: deposit.id, intentId: intent.id },
  });
  if (!done.ok) return needPerson(done.reason === "dates_taken" ? "dates_taken" : "not_bookable");
  if (done.cancelled) return needPerson("not_bookable");
  // The booking stands with or without the letter.
  await mailStayConfirmed(deposit, done.bookingCode).catch((e) => console.warn("[stay-payment] confirmation letter failed", { depositId: deposit.id, error: e instanceof Error ? e.name : "error" }));
  return { ok: true, bookingId: done.bookingId };
}

/** Deposits of this company where money came and a person has to decide. */
export async function paymentsNeedingPerson(organizationId: string): Promise<number> {
  const [r] = await requireDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(directBookingDeposits)
    .where(and(eq(directBookingDeposits.organizationId, organizationId), sql`${directBookingDeposits.attention} is not null`));
  return r?.n ?? 0;
}
