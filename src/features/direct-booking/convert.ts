import "server-only";

/**
 * A request becomes a booking. One path for a manager's click and for a verified
 * payment: the nights are checked and written under the villa's lock, and a repeat
 * returns the booking that exists.
 */

import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { bookingPayments } from "@/lib/db/schema/booking-detail";
import { bookingChannels, bookings } from "@/lib/db/schema/bookings";
import { directBookingHolds, directBookingRequests, type DirectBookingRequest } from "@/lib/db/schema/direct-booking";
import { recordAuditEvent } from "@/features/audit/services";
import { syncBookingCalendarBlock } from "@/features/availability/services";
import { askPlatformsNow } from "@/features/integrations/calendar-sync/fresh";
import { unavailableMessage, withVillaLock } from "@/features/availability/occupancy";
import { afterMoves, getSalesType, placeInType, typeVillaIds } from "@/features/sales-types/calendar";
import { runBookingAutomationForBooking } from "@/features/booking-automation/services";
import { queueNotification } from "@/features/notifications/services";
import { recordConversion } from "@/lib/marketing/service";
import { assertHoldDatesStillAvailable, releaseInternalHoldBlockForDirectHold } from "./availability";
import { syncGuestStatusForChain } from "./guest-status-lifecycle";
import { notifyRequestConverted } from "./notifications";
import { appendRequestEvent, upsertGuestByEmail } from "./services";
import { soldAs } from "./sold-as";

export interface ConvertInput {
  organizationId: string;
  requestId: string;
  finalStatus: "confirmed" | "tentative";
  actorUserId: string | null;
  channelId?: string | null;
  /** The received online payment, written together with the booking. */
  payment?: { provider: "xendit"; providerPaymentId: string; method: string | null; amountMinor: bigint; currency: string; receivedAt: Date; note: string };
  audit?: Record<string, unknown>;
}

export type ConvertResult =
  | { ok: true; bookingId: string; bookingCode: string; existed: boolean; cancelled: boolean }
  | { ok: false; reason: "not_found" | "not_open" | "dates_taken"; error: string };

export const minorToNumeric = (m: bigint) => {
  const abs = m < 0n ? -m : m;
  return `${m < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
};

/** A paid stay may arrive after its hold ran out; a cancelled or declined one is for a person. */
const OPEN_REQUEST = ["approved", "submitted", "under_review"];
const PAID_REQUEST = [...OPEN_REQUEST, "expired"];

export async function convertRequestToBooking(input: ConvertInput): Promise<ConvertResult> {
  const db = requireDb();
  const { organizationId, payment } = input;
  const mine = and(eq(directBookingRequests.id, input.requestId), eq(directBookingRequests.organizationId, organizationId));
  const [found] = await db.select().from(directBookingRequests).where(mine).limit(1);
  if (!found) return { ok: false, reason: "not_found", error: "Request not found." };
  const [hold] = await db
    .select()
    .from(directBookingHolds)
    .where(and(eq(directBookingHolds.id, found.holdId), eq(directBookingHolds.organizationId, organizationId)))
    .limit(1);
  if (!hold) return { ok: false, reason: "not_found", error: "Hold not found." };

  const allowed = payment ? PAID_REQUEST : OPEN_REQUEST;
  const closed = (r: DirectBookingRequest): ConvertResult | null =>
    allowed.includes(r.status) ? null : { ok: false, reason: "not_open", error: `Cannot convert from status ${r.status}.` };
  if (found.status !== "converted") {
    const no = closed(found);
    if (no) return no;
    if (hold.status !== "active" && !(payment && hold.status === "expired")) {
      return { ok: false, reason: "not_open", error: `Hold is ${hold.status}.` };
    }
  }

  let channelId = input.channelId ?? null;
  if (!channelId) {
    const [direct] = await db.select({ id: bookingChannels.id }).from(bookingChannels).where(eq(bookingChannels.key, "direct")).limit(1);
    channelId = direct?.id ?? null;
  }
  const guestId =
    found.guestId ??
    (await upsertGuestByEmail({
      email: found.guestEmail,
      fullName: [found.guestFirstName, found.guestLastName ?? ""].filter(Boolean).join(" ").trim(),
      phone: found.guestPhone ?? null,
      nationality: found.guestCountry ?? null,
      organizationId,
    }));
  const code = `ARC-D-${found.requestCode.slice(-8).toUpperCase()}`;
  const [codeTaken] = await db.select({ id: bookings.id }).from(bookings).where(eq(bookings.bookingCode, code)).limit(1);
  const bookingCode = codeTaken ? `${code}-${Math.random().toString(36).slice(2, 5).toUpperCase()}` : code;
  const gross = minorToNumeric(hold.totalMinor);

  // Sold as one of a pool: the booking stays the pool's, so its villa can still change.
  const sold = soldAs(hold.quoteSnapshotJson);
  const type = sold ? await getSalesType(db, organizationId, sold.id) : null;
  const pool = type && !type.archivedAt ? type : null;
  const poolVillaIds = pool ? await typeVillaIds(db, pool) : [];
  let moved: string[] = [];
  const lockIds = [found.villaId, ...poolVillaIds];
  await askPlatformsNow(lockIds);
  const done = await withVillaLock(lockIds, async (tx): Promise<ConvertResult> => {
    const pay = async (bookingId: string) => {
      if (!payment) return;
      await tx
        .insert(bookingPayments)
        .values({
          bookingId,
          organizationId,
          provider: payment.provider,
          providerPaymentId: payment.providerPaymentId,
          method: payment.method,
          amount: minorToNumeric(payment.amountMinor),
          currency: payment.currency,
          status: "captured",
          capturedAt: payment.receivedAt,
          receivedAt: payment.receivedAt,
          captureNote: payment.note,
        })
        .onConflictDoNothing();
    };
    // Read again inside the lock: a click and a webhook can come together.
    const [request] = await tx.select().from(directBookingRequests).where(mine).limit(1);
    if (!request) return { ok: false, reason: "not_found", error: "Request not found." };
    if (request.status === "converted" && request.bookingId) {
      const [b] = await tx.select({ id: bookings.id, code: bookings.bookingCode, status: bookings.status }).from(bookings).where(and(eq(bookings.id, request.bookingId), eq(bookings.organizationId, organizationId))).limit(1);
      if (!b) return { ok: false, reason: "not_found", error: "Booking not found." };
      await pay(b.id);
      // A manager made it tentative before the money came.
      if (payment && input.finalStatus === "confirmed" && b.status === "tentative") {
        await tx.update(bookings).set({ status: "confirmed", updatedAt: new Date() }).where(and(eq(bookings.id, b.id), eq(bookings.organizationId, organizationId)));
      }
      return { ok: true, bookingId: b.id, bookingCode: b.code, existed: true, cancelled: b.status === "cancelled" || b.status === "no_show" };
    }
    const no = closed(request);
    if (no) return no;
    const free = await assertHoldDatesStillAvailable(request.villaId, hold.checkIn, hold.checkOut, hold.id, undefined, tx);
    let villaId = request.villaId;
    if (!free.available) {
      // The hold ran out before the money came, and this villa is taken: another one of the pool will do.
      const placed = pool && (await placeInType(tx, pool, { from: hold.checkIn, to: hold.checkOut, lockedVillaIds: poolVillaIds, actorUserId: input.actorUserId }));
      if (placed) {
        villaId = placed.villaId;
        moved = placed.movedBookingIds;
      } else return { ok: false, reason: "dates_taken", error: unavailableMessage(free.reason) };
    }
    const [row] = await tx
      .insert(bookings)
      .values({
        organizationId,
        villaId,
        salesTypeId: pool && poolVillaIds.includes(villaId) ? pool.id : null,
        guestId,
        channelId,
        bookingCode,
        sourceReference: request.requestCode,
        status: input.finalStatus,
        checkIn: hold.checkIn,
        checkOut: hold.checkOut,
        nights: hold.nights,
        adults: request.guestCount,
        children: 0,
        currency: hold.currency,
        grossAmount: gross,
        cleaningFeeAmount: "0",
        channelFeeAmount: "0",
        paymentFeeAmount: "0",
        netExpectedAmount: gross,
        notes: request.specialRequests ?? null,
      })
      .returning({ id: bookings.id });
    await pay(row.id);
    const now = new Date();
    await tx
      .update(directBookingRequests)
      .set({ status: "converted", bookingId: row.id, villaId, guestId, reviewedBy: input.actorUserId, reviewedAt: now, updatedAt: now })
      .where(eq(directBookingRequests.id, request.id));
    await tx.update(directBookingHolds).set({ status: "converted", convertedBookingId: row.id, villaId, updatedAt: now }).where(eq(directBookingHolds.id, hold.id));
    return { ok: true, bookingId: row.id, bookingCode, existed: false, cancelled: false };
  });
  if (!done.ok) return done;
  if (done.existed) return done;

  // The booking exists from here on. What follows must not undo it.
  const after = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      console.warn(`[direct-booking] ${what} failed after conversion`, { bookingId: done.bookingId, error: e instanceof Error ? e.name : "error" });
    }
  };
  await after("event", () =>
    appendRequestEvent({
      requestId: input.requestId,
      eventType: "converted_to_booking",
      actorType: input.actorUserId ? "internal" : "system",
      actorUserId: input.actorUserId,
      message: `Converted to booking ${done.bookingCode}`,
      metadataJson: { bookingId: done.bookingId },
    }),
  );
  await after("calendar", async () => {
    await releaseInternalHoldBlockForDirectHold(hold.id);
    await afterMoves(moved);
    await syncBookingCalendarBlock(done.bookingId, input.actorUserId);
  });
  await after("automation", () => runBookingAutomationForBooking(done.bookingId));
  await after("guest notice", () => notifyRequestConverted({ requestId: input.requestId, bookingCode: done.bookingCode, organizationId }));
  await after("team notice", () =>
    queueNotification({
      recipientType: "role",
      organizationId,
      channel: "in_app",
      templateKey: "direct_booking.booking_confirmed",
      title: `Direct booking confirmed — ${done.bookingCode}`,
      body: `${input.finalStatus === "confirmed" ? "Confirmed" : "Tentative"} booking issued from ${found.requestCode}.`,
      dedupeKey: `direct-booking-confirmed:${done.bookingId}`,
      payload: { bookingId: done.bookingId, bookingCode: done.bookingCode, role: "booking_manager" },
      priority: "normal",
    }),
  );
  await after("guest status", () => syncGuestStatusForChain({ bookingId: done.bookingId }));
  await recordAuditEvent({
    organizationId,
    actorUserId: input.actorUserId,
    action: "direct_booking.request.convert",
    entityType: "direct_booking_request",
    entityId: input.requestId,
    after: { bookingId: done.bookingId, bookingCode: done.bookingCode, finalStatus: input.finalStatus, ...input.audit },
  });
  await after("attribution", () =>
    recordConversion({
      organizationId,
      conversionType: "reservation_booked",
      conversionValueMinor: hold.totalMinor,
      conversionCurrency: hold.currency,
      convertedAt: new Date(),
      metadata: { via: "direct_booking.convert", bookingId: done.bookingId, bookingCode: done.bookingCode, requestId: input.requestId, finalStatus: input.finalStatus },
    }),
  );
  return done;
}
