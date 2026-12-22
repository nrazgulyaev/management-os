"use server";

import { requireInternalUser } from "@/features/auth/permissions";
import {
  resolveConflictByConfirmingNew as confirmNew,
  resolveConflictByRejectingNew as rejectNew,
} from "./service";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Server actions for /development-os/channels/conflicts.
 *
 * The channel-manager service module used to be "use server" itself, which
 * made every export — including the unauthenticated cron/webhook
 * orchestration (handleIncomingReservation, sync*, pull*,
 * handleWebhookForChannel) — a potential RPC. It is now server-only; only
 * these two operator actions are RPC-reachable, and they require an
 * internal user (they cancel bookings) on top of the service's own
 * org scoping.
 */
export async function resolveConflictByConfirmingNew(
  channelReservationId: string,
): Promise<{ ok: boolean; error?: string }> {
  return userFacing(async () => {
  await requireInternalUser();
  return confirmNew(channelReservationId);
});
}

export async function resolveConflictByRejectingNew(
  channelReservationId: string,
): Promise<{ ok: boolean; error?: string }> {
  return userFacing(async () => {
  await requireInternalUser();
  return rejectNew(channelReservationId);
});
}
