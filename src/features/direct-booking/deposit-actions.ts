"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { directBookingRequests } from "@/lib/db/schema/direct-booking";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { queueNotification } from "@/features/notifications/services";
import {
  appendDepositEvent,
  ensureDepositForRequest,
  getDepositById,
  getDepositForRequest,
  patchDepositStatus,
} from "./deposits";
import { getHoldById } from "./services";
import { closeOpenInvoices, onlineCharge } from "./stay-payments";
import { completeRefund, dropRefund, requestRefund, sendRefund, type RefundOutcome } from "./stay-refunds";
import { syncGuestStatusForChain } from "./guest-status-lifecycle";
import { selectPaymentProvider } from "@/features/payments/provider-selector";
import type { ActionResult } from "@/features/projects/actions";

const depositIdSchema = z.object({ id: z.string().uuid() });
const requestIdSchema = z.object({ requestId: z.string().uuid() });

// =============================================================================
// Create / recreate session
// =============================================================================

export async function createOrRecreateDepositSessionAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("direct_booking.deposit.write");
  const parsed = requestIdSchema.safeParse({
    requestId: formData.get("requestId"),
  });
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  // TENANCY: a cross-org request id reads as not-found before any deposit write.
  const [request] = await db
    .select()
    .from(directBookingRequests)
    .where(
      and(
        eq(directBookingRequests.id, parsed.data.requestId),
        eq(directBookingRequests.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!request) return { ok: false, error: "Request not found." };
  // Cancel any outstanding deposit first so we recreate cleanly.
  const existing = await getDepositForRequest(request.id);
  if (
    existing &&
    existing.status !== "paid" &&
    existing.status !== "manually_marked_paid" &&
    existing.status !== "refunded"
  ) {
    await patchDepositStatus(existing.id, "cancelled", {
      cancelledAt: new Date(),
    });
    await appendDepositEvent({
      depositId: existing.id,
      eventType: "cancelled",
      actorType: "internal",
      actorUserId: me?.id ?? null,
      message: "Cancelled to recreate session",
    });
  }
  const hold = await getHoldById(request.holdId, organizationId);
  if (!hold) return { ok: false, error: "Hold not found." };
  await closeOpenInvoices(organizationId, { holdId: hold.id });
  // The price comes from the hold, never from the form.
  const online = await onlineCharge(organizationId, hold.totalMinor, hold.currency);
  const out = await ensureDepositForRequest({
    holdId: request.holdId,
    requestId: request.id,
    totalMinor: hold.totalMinor,
    currency: hold.currency,
    ...(online ? { policy: { kind: "fixed" as const, fixedMinor: online.dueNowMinor } } : {}),
    createdBy: me?.id ?? null,
  });
  if (!out) {
    return { ok: false, error: "Could not create session." };
  }
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "direct_booking.deposit.session.create",
    entityType: "direct_booking_deposit",
    entityId: out.deposit.id,
    after: { recreated: !!existing, providerKey: out.deposit.providerKey },
  });
  revalidatePath(`/dashboard/direct-bookings/requests/${request.id}`);
  revalidatePath(
    `/dashboard/direct-bookings/deposits/${out.deposit.id}`,
  );
  return { ok: true };
}

// =============================================================================
// Manually mark paid
// =============================================================================

export async function markDepositManuallyPaidAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("direct_booking.deposit.mark_paid");
  const parsed = depositIdSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const deposit = await getDepositById(parsed.data.id, organizationId);
  if (!deposit) {
    return { ok: false, error: "Deposit not found." };
  }
  if (
    deposit.status === "paid" ||
    deposit.status === "manually_marked_paid"
  ) {
    return { ok: true };
  }
  const updated = await patchDepositStatus(
    deposit.id,
    "manually_marked_paid",
    {
      paidAt: new Date(),
    },
  );
  if (!updated) return { ok: false, error: "Update failed." };
  await closeOpenInvoices(organizationId, { depositId: deposit.id });
  await appendDepositEvent({
    depositId: deposit.id,
    eventType: "manually_marked_paid",
    actorType: "internal",
    actorUserId: me?.id ?? null,
    message: "Marked paid by admin",
  });
  await queueNotification({
    recipientType: "role",
    organizationId: deposit.organizationId ?? undefined,
    channel: "in_app",
    templateKey: "direct_booking.deposit_marked_paid",
    title: "Deposit marked paid",
    body: `Deposit ${deposit.depositCode} marked paid manually.`,
    dedupeKey: `deposit-marked-paid:${deposit.id}`,
    payload: { depositId: deposit.id, role: "booking_manager" }, priority: "normal",
  });
  await syncGuestStatusForChain({ depositId: deposit.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "direct_booking.deposit.mark_paid",
    entityType: "direct_booking_deposit",
    entityId: deposit.id,
  });
  revalidatePath(`/dashboard/direct-bookings/deposits/${deposit.id}`);
  if (deposit.requestId) {
    revalidatePath(`/dashboard/direct-bookings/requests/${deposit.requestId}`);
  }
  return { ok: true };
}

// =============================================================================
// Mark failed / cancel
// =============================================================================

export async function markDepositFailedAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("direct_booking.deposit.write");
  const parsed = depositIdSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const me = await getCurrentAppUser();
  const reason = (formData.get("reason") as string | null) ?? null;
  const organizationId = await requireOrgId();
  const deposit = await getDepositById(parsed.data.id, organizationId);
  if (!deposit) {
    return { ok: false, error: "Deposit not found." };
  }
  if (
    deposit.status === "paid" ||
    deposit.status === "manually_marked_paid"
  ) {
    return { ok: false, error: "Deposit already paid." };
  }
  await patchDepositStatus(deposit.id, "failed", { failedAt: new Date() });
  await appendDepositEvent({
    depositId: deposit.id,
    eventType: "provider_failed",
    actorType: "internal",
    actorUserId: me?.id ?? null,
    message: reason,
  });
  await queueNotification({
    recipientType: "role",
    organizationId: deposit.organizationId ?? undefined,
    channel: "in_app",
    templateKey: "direct_booking.deposit_failed",
    title: "Deposit failed",
    body: `Deposit ${deposit.depositCode} failed.`,
    dedupeKey: `deposit-failed:${deposit.id}`,
    payload: { depositId: deposit.id, role: "finance_manager" }, priority: "normal",
  });
  await syncGuestStatusForChain({ depositId: deposit.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "direct_booking.deposit.fail",
    entityType: "direct_booking_deposit",
    entityId: deposit.id,
    after: { reason },
  });
  revalidatePath(`/dashboard/direct-bookings/deposits/${deposit.id}`);
  return { ok: true };
}

export async function cancelDepositAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("direct_booking.deposit.write");
  const parsed = depositIdSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const deposit = await getDepositById(parsed.data.id, organizationId);
  if (!deposit) {
    return { ok: false, error: "Deposit not found." };
  }
  if (
    deposit.status === "paid" ||
    deposit.status === "manually_marked_paid"
  ) {
    return { ok: false, error: "Cannot cancel a paid deposit." };
  }
  await closeOpenInvoices(organizationId, { depositId: deposit.id });
  // Best-effort cancellation upstream.
  try {
    const provider = selectPaymentProvider(
      deposit.providerKey as Parameters<typeof selectPaymentProvider>[0],
    );
    await provider.cancelSession({
      depositId: deposit.id,
      providerSessionId: deposit.providerSessionId,
    });
  } catch {
    /* ignore */
  }
  await patchDepositStatus(deposit.id, "cancelled", {
    cancelledAt: new Date(),
  });
  await appendDepositEvent({
    depositId: deposit.id,
    eventType: "cancelled",
    actorType: "internal",
    actorUserId: me?.id ?? null,
  });
  await syncGuestStatusForChain({ depositId: deposit.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "direct_booking.deposit.cancel",
    entityType: "direct_booking_deposit",
    entityId: deposit.id,
  });
  revalidatePath(`/dashboard/direct-bookings/deposits/${deposit.id}`);
  return { ok: true };
}

// =============================================================================
// Refunds
// =============================================================================

export type RefundActionResult = { ok: true; status: string } | { ok: false; error: string };

const refundSchema = z.object({
  depositId: z.string().uuid(),
  /** Minor units of the booking's currency. */
  amountMinor: z.string().regex(/^\d{1,18}$/),
  reason: z.string().trim().min(3, "Say why the money goes back.").max(500),
  extraIntentId: z.string().uuid().optional(),
});
const refundIdSchema = z.object({ refundId: z.string().uuid(), proofNote: z.string().trim().max(500).optional() });

async function refundActor() {
  await requirePermission("direct_booking.deposit.refund");
  return { organizationId: await requireOrgId(), actorUserId: (await getCurrentAppUser())?.id ?? null };
}
function shown(r: RefundOutcome | null): RefundActionResult {
  revalidatePath("/dashboard/direct-bookings", "layout");
  revalidatePath("/dashboard/bookings", "layout");
  return r?.ok ? { ok: true, status: r.status } : { ok: false, error: r?.error ?? "Refund not found." };
}

export async function requestRefundAction(input: z.input<typeof refundSchema>): Promise<RefundActionResult> {
  const actor = await refundActor();
  const p = refundSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Check the amount and the reason." };
  return shown(await requestRefund({ ...actor, depositId: p.data.depositId, amountMinor: BigInt(p.data.amountMinor), reason: p.data.reason, extraIntentId: p.data.extraIntentId }));
}

/** The provider never answered: ask again with the same reference. */
export async function askRefundAgainAction(input: { refundId: string }): Promise<RefundActionResult> {
  const actor = await refundActor();
  const p = refundIdSchema.safeParse(input);
  return p.success ? shown(await sendRefund(actor.organizationId, p.data.refundId)) : { ok: false, error: "Refund not found." };
}

export async function refundSentByHandAction(input: { refundId: string; proofNote: string }): Promise<RefundActionResult> {
  const actor = await refundActor();
  const p = refundIdSchema.safeParse(input);
  return p.success ? shown(await completeRefund(actor.organizationId, p.data.refundId, { actorUserId: actor.actorUserId, proofNote: p.data.proofNote ?? "" })) : { ok: false, error: "Refund not found." };
}

export async function withdrawRefundAction(input: { refundId: string }): Promise<RefundActionResult> {
  const actor = await refundActor();
  const p = refundIdSchema.safeParse(input);
  return p.success ? shown(await dropRefund(actor.organizationId, p.data.refundId, actor.actorUserId)) : { ok: false, error: "Refund not found." };
}
