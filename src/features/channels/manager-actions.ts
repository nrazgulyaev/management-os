"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema/bookings";
import { channelConnections } from "@/lib/db/schema/channel-manager";
import {
  pullAndIngestReservationsForConnection,
  syncInventoryForConnection,
  syncRatesForConnection,
} from "@/lib/channel-manager/service";
import { syncBookingCalendarBlock } from "@/features/availability/services";
import { connectionChannel } from "./manager";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { canManageEntity } from "@/features/auth/permissions";
import type { ActionResult } from "@/features/projects/actions";

/**
 * Channel manager, write side. Each action reports what really happened: a villa
 * without a working connection answers "not connected", never "sent".
 */

const PUSH_PATH = "/dashboard/channels/manager";

// ---------------------------------------------------------------------------
// (a) Send one villa's calendar and prices to one channel now.
// ---------------------------------------------------------------------------
const sendSchema = z.object({
  villaId: z.string().uuid(),
  channelKey: z.string().min(1).max(64),
});

export async function sendVillaToChannelAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { message?: string }> {
  if (!(await canManageEntity("channel"))) {
    return { ok: false, error: "Not authorised." };
  }
  const parsed = sendSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Choose a villa and a channel." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  if (!me) return { ok: false, error: "Not authorised." };
  const organizationId = me.organizationId;
  const { villaId, channelKey } = parsed.data;

  const [conn] = await db
    .select({ id: channelConnections.id, status: channelConnections.status, direct: channelConnections.transportAccountId })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.organizationId, organizationId),
        eq(channelConnections.villaId, villaId),
        eq(channelConnections.channel, connectionChannel(channelKey)),
        ne(channelConnections.status, "archived"),
      ),
    )
    .limit(1);
  if (!conn) return { ok: false, error: "Not connected. Nothing was sent." };
  if (conn.direct) return { ok: true, message: "Direct connection: changes are sent by themselves. See the status page." };

  // Availability first: a wrong price costs less than a double booking.
  const calendar = await syncInventoryForConnection(conn.id, { triggerSource: "manual" });
  const prices = calendar.ok
    ? await syncRatesForConnection(conn.id, { triggerSource: "manual" })
    : null;
  await recordAuditEvent({
    organizationId,
    actorUserId: me.id,
    action: "channel.send",
    entityType: "channel_connection",
    entityId: conn.id,
    after: { calendarOk: calendar.ok, pricesOk: prices?.ok ?? false, error: calendar.error ?? prices?.error ?? null },
  });
  revalidatePath(PUSH_PATH);
  if (!calendar.ok) return { ok: false, error: calendar.error ?? "The channel did not accept the calendar." };
  if (!prices?.ok) {
    return { ok: false, error: `Calendar sent. Prices not sent: ${prices?.error ?? "the channel refused them"}` };
  }
  return { ok: true, message: `Sent: ${calendar.recordsSucceeded} dates, ${prices.recordsSucceeded} prices` };
}

// ---------------------------------------------------------------------------
// (b) Double-booking resolution — keep the winner, cancel + close the loser.
// ---------------------------------------------------------------------------
const resolveSchema = z.object({
  winnerBookingId: z.string().uuid(),
  loserBookingId: z.string().uuid(),
});

export async function resolveDoubleBookingAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await canManageEntity("booking"))) {
    return { ok: false, error: "Not authorised." };
  }
  const parsed = resolveSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing booking ids." };
  const { winnerBookingId, loserBookingId } = parsed.data;
  if (winnerBookingId === loserBookingId) {
    return { ok: false, error: "Winner and loser must be different bookings." };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  if (!me) return { ok: false, error: "Not authorised." };
  const organizationId = me.organizationId;

  // Tenant scope: both bookings must belong to the caller's org. A cross-org
  // id simply doesn't come back, so the not-found guard below cancels nothing.
  const rows = await db
    .select({
      id: bookings.id,
      villaId: bookings.villaId,
      bookingCode: bookings.bookingCode,
      status: bookings.status,
      channelId: bookings.channelId,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
    })
    .from(bookings)
    .where(
      and(
        inArray(bookings.id, [winnerBookingId, loserBookingId]),
        eq(bookings.organizationId, organizationId),
      ),
    );
  const winner = rows.find((r) => r.id === winnerBookingId);
  const loser = rows.find((r) => r.id === loserBookingId);
  if (!winner || !loser) return { ok: false, error: "Booking not found." };
  if (winner.villaId !== loser.villaId) {
    return { ok: false, error: "Bookings are not on the same villa." };
  }
  if (loser.status === "cancelled") {
    return { ok: false, error: "That booking is already cancelled." };
  }
  if (loser.status === "checked_in" || loser.status === "checked_out") {
    return { ok: false, error: "That guest has already arrived. Move them to another villa instead." };
  }

  try {
    await db
      .update(bookings)
      .set({
        status: "cancelled",
        notes: sql`COALESCE(${bookings.notes} || E'\n', '') || ${`Cancelled via channel-conflict resolution — superseded by ${winner.bookingCode}.`}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(bookings.id, loser.id),
          eq(bookings.organizationId, organizationId),
        ),
      );
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to resolve conflict.",
    };
  }

  // Free the cancelled booking's nights in the calendar too.
  await syncBookingCalendarBlock(loser.id, me.id);

  await recordAuditEvent({
    organizationId,
    actorUserId: me.id,
    action: "booking.cancel.conflict_resolution",
    entityType: "booking",
    entityId: loser.id,
    before: { status: loser.status },
    after: { status: "cancelled" },
    metadata: {
      reason: "channel_conflict_resolution",
      winnerBookingId: winner.id,
      winnerBookingCode: winner.bookingCode,
      villaId: loser.villaId,
      closedDates: { checkIn: loser.checkIn, checkOut: loser.checkOut },
    },
  });

  revalidatePath(PUSH_PATH);
  revalidatePath("/dashboard/bookings");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// (c) Try a connection's sync again, for real.
// ---------------------------------------------------------------------------
const retrySchema = z.object({
  connectionId: z.string().uuid(),
  syncType: z
    .enum(["inventory_push", "rates_push", "reservations_pull"])
    .default("inventory_push"),
});

export async function retryConnectionSyncAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { message?: string }> {
  if (!(await canManageEntity("channel"))) {
    return { ok: false, error: "Not authorised." };
  }
  const parsed = retrySchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing connection id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  if (!me) return { ok: false, error: "Not authorised." };
  const organizationId = me.organizationId;
  const { connectionId, syncType } = parsed.data;

  // Tenant scope: a cross-org connectionId reads as the existing not-found path.
  const [conn] = await db
    .select({ id: channelConnections.id, channel: channelConnections.channel })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, connectionId),
        eq(channelConnections.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!conn) return { ok: false, error: "Connection not found." };

  // Each of these writes its own sync log and the connection's last result.
  const result =
    syncType === "rates_push"
      ? await syncRatesForConnection(conn.id, { triggerSource: "manual" })
      : syncType === "reservations_pull"
        ? await pullAndIngestReservationsForConnection(conn.id)
        : await syncInventoryForConnection(conn.id, { triggerSource: "manual" });

  if (result.ok) {
    // The channel answered, so the connection is working again.
    await db
      .update(channelConnections)
      .set({ status: "active", updatedAt: new Date() })
      .where(
        and(
          eq(channelConnections.id, conn.id),
          eq(channelConnections.organizationId, organizationId),
          eq(channelConnections.status, "error"),
        ),
      );
  }

  await recordAuditEvent({
    organizationId,
    actorUserId: me.id,
    action: "channel.connection.retry_sync",
    entityType: "channel_connection",
    entityId: conn.id,
    after: { syncType, ok: result.ok, error: result.error ?? null },
    metadata: { channel: conn.channel },
  });
  revalidatePath(PUSH_PATH);
  return result.ok
    ? { ok: true, message: `Done: ${result.recordsSucceeded} records` }
    : { ok: false, error: result.error ?? "The sync failed." };
}
