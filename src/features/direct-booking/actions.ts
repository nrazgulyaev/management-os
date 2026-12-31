"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { directBookingRequests } from "@/lib/db/schema/direct-booking";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  appendRequestEvent,
  getHoldById,
  updateHoldStatus,
  updateRequestStatus,
} from "./services";
import { getDepositForRequest } from "./deposits";
import { depositAllowsBookingConversion } from "./deposits-pure";
import {
  releaseInternalHoldBlockForDirectHold,
  syncHoldStatusToCalendarBlock,
} from "./availability";
import { holdIsActive } from "./hold-pure";
import {
  notifyRequestApproved,
  notifyRequestRejected,
  notifyRequestUnderReview,
} from "./notifications";
import { syncGuestStatusForChain } from "./guest-status-lifecycle";
import {
  convertRequestSchema,
  decisionSchema,
  holdIdSchema,
  requestIdSchema,
} from "./schema";
import { convertRequestToBooking } from "./convert";
import { closeOpenInvoices, onlineCharge } from "./stay-payments";
import type { ActionResult } from "@/features/projects/actions";

// =============================================================================
// Admin actions
// =============================================================================

export async function markDirectBookingUnderReviewAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("direct_booking.write");
  const parsed = requestIdSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const me = await getCurrentAppUser();
  const updated = await updateRequestStatus(parsed.data.id, "under_review", {
    reviewedBy: me?.id ?? null,
    reviewedAt: new Date(),
  }, await requireOrgId());
  if (!updated) return { ok: false, error: "Request not found." };
  await appendRequestEvent({
    requestId: parsed.data.id,
    eventType: "under_review",
    actorType: "internal",
    actorUserId: me?.id ?? null,
    message: "Marked under review",
  });
  await notifyRequestUnderReview({
    requestId: parsed.data.id,
    requestCode: updated.requestCode,
    organizationId: updated.organizationId,
  });
  await syncGuestStatusForChain({ requestId: parsed.data.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "direct_booking.request.under_review",
    entityType: "direct_booking_request",
    entityId: parsed.data.id,
  });
  revalidatePath(`/dashboard/direct-bookings/requests/${parsed.data.id}`);
  return { ok: true };
}

export async function approveDirectBookingRequestAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("direct_booking.approve");
  const parsed = decisionSchema.safeParse(
    Object.fromEntries(formData.entries()),
  );
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const me = await getCurrentAppUser();
  const updated = await updateRequestStatus(parsed.data.id, "approved", {
    reviewedBy: me?.id ?? null,
    reviewedAt: new Date(),
    decisionNote: parsed.data.decisionNote ?? null,
  }, await requireOrgId());
  if (!updated) return { ok: false, error: "Request not found." };
  await appendRequestEvent({
    requestId: parsed.data.id,
    eventType: "approved",
    actorType: "internal",
    actorUserId: me?.id ?? null,
    message: parsed.data.decisionNote ?? null,
  });
  await notifyRequestApproved({
    requestId: parsed.data.id,
    requestCode: updated.requestCode,
    organizationId: updated.organizationId,
  });
  await syncGuestStatusForChain({ requestId: parsed.data.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "direct_booking.request.approve",
    entityType: "direct_booking_request",
    entityId: parsed.data.id,
    after: { decisionNote: parsed.data.decisionNote ?? null },
  });
  revalidatePath(`/dashboard/direct-bookings/requests/${parsed.data.id}`);
  return { ok: true };
}

export async function rejectDirectBookingRequestAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("direct_booking.approve");
  const parsed = decisionSchema.safeParse(
    Object.fromEntries(formData.entries()),
  );
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const me = await getCurrentAppUser();
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const updated = await updateRequestStatus(parsed.data.id, "rejected", {
    reviewedBy: me?.id ?? null,
    reviewedAt: new Date(),
    decisionNote: parsed.data.decisionNote ?? null,
  }, await requireOrgId());
  if (!updated) return { ok: false, error: "Request not found." };
  // Release the underlying hold + calendar block. The request was org-verified
  // by updateRequestStatus above, so its hold shares the same org — thread it
  // through so the hold UPDATE is org-gated too.
  await updateHoldStatus(updated.holdId, "rejected", undefined, updated.organizationId);
  await closeOpenInvoices(updated.organizationId, { holdId: updated.holdId });
  await releaseInternalHoldBlockForDirectHold(updated.holdId);
  await appendRequestEvent({
    requestId: parsed.data.id,
    eventType: "rejected",
    actorType: "internal",
    actorUserId: me?.id ?? null,
    message: parsed.data.decisionNote ?? null,
  });
  await notifyRequestRejected({
    requestId: parsed.data.id,
    requestCode: updated.requestCode,
    organizationId: updated.organizationId,
  });
  await syncGuestStatusForChain({ requestId: parsed.data.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "direct_booking.request.reject",
    entityType: "direct_booking_request",
    entityId: parsed.data.id,
    after: { decisionNote: parsed.data.decisionNote ?? null },
  });
  revalidatePath(`/dashboard/direct-bookings/requests/${parsed.data.id}`);
  return { ok: true };
}

export async function convertDirectBookingRequestToBookingAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { bookingId?: string; bookingCode?: string }> {
  await requirePermission("direct_booking.convert");
  const parsed = convertRequestSchema.safeParse(
    Object.fromEntries(formData.entries()),
  );
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  // TENANCY: resolve the caller's org up front (reused for the booking insert)
  // and AND it into the request load — a cross-org id → "Request not found".
  const organizationId = await requireOrgId();

  const [request] = await db
    .select()
    .from(directBookingRequests)
    .where(
      and(
        eq(directBookingRequests.id, parsed.data.id),
        eq(directBookingRequests.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!request) return { ok: false, error: "Request not found." };
  if (!["approved", "submitted", "under_review"].includes(request.status)) {
    return {
      ok: false,
      error: `Cannot convert from status ${request.status}.`,
    };
  }
  // TENANCY: the request was already org-verified above; thread the org into
  // the hold load too (defence-in-depth — the hold belongs to the same org).
  const hold = await getHoldById(request.holdId, organizationId);
  if (!hold) return { ok: false, error: "Hold not found." };
  if (
    hold.status !== "active" &&
    hold.status !== "converted"
  ) {
    return { ok: false, error: `Hold is ${hold.status}.` };
  }

  // Prompt 106 — deposit gate.
  const deposit = await getDepositForRequest(request.id);
  const depositPaid =
    deposit != null && depositAllowsBookingConversion(
      deposit.status as Parameters<typeof depositAllowsBookingConversion>[0],
    );
  let effectiveFinalStatus = parsed.data.finalStatus;
  if (!depositPaid) {
    if (!parsed.data.convertWithoutDeposit) {
      return {
        ok: false,
        error: "Deposit is not marked paid yet.",
      };
    }
    // Without online payment a request is answered by a person, so whoever makes bookings
    // makes this one too. With it, skipping the payment is for those who run direct booking.
    if (await onlineCharge(organizationId, hold.totalMinor, hold.currency)) {
      try {
        await requirePermission("direct_booking.manage");
      } catch {
        return {
          ok: false,
          error: "This stay is paid online. A booking manager or a director can book it without payment.",
        };
      }
    }
    // Override always lands as tentative (never confirmed).
    effectiveFinalStatus = "tentative";
  }

  const done = await convertRequestToBooking({
    organizationId,
    requestId: request.id,
    finalStatus: effectiveFinalStatus,
    actorUserId: me?.id ?? null,
    channelId: parsed.data.channelId ?? null,
    audit: {
      depositPaid,
      convertWithoutDeposit: parsed.data.convertWithoutDeposit ?? false,
      overrideReason: parsed.data.overrideReason ?? null,
    },
  });
  if (!done.ok) return { ok: false, error: done.error };
  // Booked by hand: an open payment page must not take the money a second time.
  if (depositPaid) await closeOpenInvoices(organizationId, { holdId: hold.id });

  revalidatePath(`/dashboard/direct-bookings/requests/${parsed.data.id}`);
  revalidatePath(`/dashboard/bookings/${done.bookingId}`);
  return { ok: true, bookingId: done.bookingId, bookingCode: done.bookingCode };
}

export async function cancelDirectBookingHoldAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("direct_booking.write");
  const parsed = holdIdSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const me = await getCurrentAppUser();
  // TENANCY: resolve the caller's org and AND it into the hold load so a
  // cross-org hold id → "Hold not found" (no cross-tenant write). The org
  // is also threaded into updateHoldStatus so the WHERE is org-gated.
  const organizationId = await requireOrgId();
  const hold = await getHoldById(parsed.data.id, organizationId);
  if (!hold) return { ok: false, error: "Hold not found." };
  if (hold.status !== "active") {
    return { ok: false, error: `Hold is ${hold.status}.` };
  }
  if (
    !holdIsActive({
      status: hold.status as Parameters<typeof holdIsActive>[0]["status"],
      expiresAt: hold.expiresAt,
    })
  ) {
    return { ok: false, error: "Hold has expired." };
  }
  await updateHoldStatus(hold.id, "cancelled", undefined, organizationId);
  await closeOpenInvoices(organizationId, { holdId: hold.id });
  await releaseInternalHoldBlockForDirectHold(hold.id);
  await syncHoldStatusToCalendarBlock(hold.id);
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "direct_booking.hold.cancel",
    entityType: "direct_booking_hold",
    entityId: hold.id,
  });
  revalidatePath("/dashboard/direct-bookings/holds");
  revalidatePath(`/dashboard/direct-bookings/${hold.id}`);
  return { ok: true };
}
