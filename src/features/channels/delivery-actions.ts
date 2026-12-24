"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canManageEntity, getCurrentUserContext } from "@/features/auth/permissions";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { env } from "@/lib/env";
import { resolveConflictByConfirmingNew, resolveConflictByRejectingNew } from "@/lib/channel-manager/service";
import { resolveAlert } from "@/lib/channel-manager/delivery/alerts";
import {
  chooseListing,
  finishSignIn,
  goLive,
  isSalesChannel,
  linkVilla,
  listPlatformListings,
  openLeftoverNights,
  retryVilla,
  saveAccount,
  setStopped,
  startConnection,
  type Actor,
  type Result,
  setMessages,
} from "@/lib/channel-manager/delivery/setup";
import { getWorkTools } from "@/features/workspace/tools";
import type { PlatformListing, SalesChannel } from "@/lib/channel-manager/delivery/transport";

/**
 * Live channels, write side: permission and input here, the work in
 * `lib/channel-manager/delivery/setup.ts`, which filters by company and keeps the
 * audit trail.
 */

const DENIED = { ok: false as const, error: "You don't have permission to change channels." };
const INVALID = { ok: false as const, error: "Please check what you entered." };
const id = z.string().uuid();
const channel = z.string().refine(isSalesChannel).transform((v) => v as SalesChannel);

async function actor(): Promise<Actor | null> {
  if (!(await canManageEntity("channel"))) return null;
  const me = await getCurrentAppUser();
  return me ? { organizationId: me.organizationId, userId: me.id } : null;
}

const publicUrl = () => (env.server.APP_BASE_URL ?? "").replace(/\/+$/, "");
const refresh = () => revalidatePath("/dashboard/channels", "layout");

/** The key itself is only for the people who answer for the company. */
export async function saveChannelAccountAction(input: { apiKey: string; environment: string }): Promise<Result<{ warning?: string }>> {
  const me = await actor();
  const ctx = await getCurrentUserContext();
  if (!me || !ctx.roles.some((r) => r === "super_admin" || r === "director")) {
    return { ok: false, error: "Only a director or administrator can change this." };
  }
  const p = z.object({ apiKey: z.string().trim().min(10).max(500), environment: z.enum(["staging", "production"]) }).safeParse(input);
  if (!p.success) return INVALID;
  const r = await saveAccount(me, { ...p.data, publicUrl: publicUrl() || null });
  refresh();
  return r;
}

export async function prepareVillaForChannelsAction(villaId: string): Promise<Result> {
  const me = await actor();
  if (!me) return DENIED;
  if (!id.safeParse(villaId).success) return INVALID;
  const r = await linkVilla(me, villaId);
  refresh();
  return r;
}

export async function startChannelConnectionAction(input: {
  villaId: string;
  channel: string;
  platformPropertyId?: string;
}): Promise<Result<{ connectionId: string; signInUrl?: string; listings?: PlatformListing[] }>> {
  const me = await actor();
  if (!me) return DENIED;
  const p = z.object({ villaId: id, channel, platformPropertyId: z.string().trim().max(60).optional() }).safeParse(input);
  if (!p.success) return INVALID;
  return startConnection(me, { ...p.data, publicUrl: publicUrl() });
}

export async function finishChannelSignInAction(input: { state: string; channelId: string }): Promise<Result<{ connectionId: string; villaId: string; villaName: string }>> {
  const me = await actor();
  if (!me) return DENIED;
  const p = z.object({ state: z.string().max(300), channelId: id }).safeParse(input);
  return p.success ? finishSignIn(me, p.data) : INVALID;
}

export async function listPlatformListingsAction(connectionId: string): Promise<Result<{ listings: PlatformListing[] }>> {
  const me = await actor();
  if (!me) return DENIED;
  return id.safeParse(connectionId).success ? listPlatformListings(me, connectionId) : INVALID;
}

export async function choosePlatformListingAction(input: {
  connectionId: string;
  listingId: string;
  rateId?: string;
  platformPropertyId?: string;
}): Promise<Result> {
  const me = await actor();
  if (!me) return DENIED;
  const p = z
    .object({ connectionId: id, listingId: z.string().min(1).max(100), rateId: z.string().max(100).optional(), platformPropertyId: z.string().trim().max(60).optional() })
    .safeParse(input);
  if (!p.success) return INVALID;
  const r = await chooseListing(me, p.data);
  refresh();
  return r;
}

export async function goLiveAction(villaId: string): Promise<Result<{ live: string[]; failed: Array<{ channel: string; reason: string }> }>> {
  const me = await actor();
  if (!me) return DENIED;
  if (!id.safeParse(villaId).success) return INVALID;
  const r = await goLive(me, villaId);
  refresh();
  return r;
}

export async function setChannelSendingAction(input: {
  scope: "company" | "villa" | "channel";
  targetId?: string;
  stopped: boolean;
}): Promise<Result> {
  const me = await actor();
  if (!me) return DENIED;
  const p = z.object({ scope: z.enum(["company", "villa", "channel"]), targetId: id.optional(), stopped: z.boolean() }).safeParse(input);
  if (!p.success || (p.data.scope !== "company" && !p.data.targetId)) return INVALID;
  const { scope, targetId, stopped } = p.data;
  const r = await setStopped(
    me,
    scope === "company" ? { kind: "company" } : scope === "villa" ? { kind: "villa", villaId: targetId! } : { kind: "channel", connectionId: targetId! },
    stopped,
  );
  refresh();
  return r;
}

export async function retryVillaSendingAction(villaId: string): Promise<Result<{ count: number }>> {
  const me = await actor();
  if (!me) return DENIED;
  if (!id.safeParse(villaId).success) return INVALID;
  const r = await retryVilla(me, villaId);
  refresh();
  return r;
}

/** A platform booked nights that are taken: keep what the calendar has, or take the platform's booking. */
export async function resolveChannelConflictAction(input: { reservationId: string; decision: "keep_ours" | "take_theirs" }): Promise<Result> {
  const me = await actor();
  if (!me) return DENIED;
  const p = z.object({ reservationId: id, decision: z.enum(["keep_ours", "take_theirs"]) }).safeParse(input);
  if (!p.success) return INVALID;
  // Taking the platform's booking cancels one of ours.
  if (p.data.decision === "take_theirs" && !(await canManageEntity("booking"))) {
    return { ok: false, error: "You don't have permission to cancel bookings." };
  }
  const resolve = p.data.decision === "keep_ours" ? resolveConflictByRejectingNew : resolveConflictByConfirmingNew;
  const r = await resolve(p.data.reservationId);
  if (!r.ok) return { ok: false, error: r.error ?? "That did not work." };
  await resolveAlert(me.organizationId, "double_booking", p.data.reservationId);
  refresh();
  return { ok: true };
}

export async function openLeftoverNightsAction(blockId: string): Promise<Result> {
  const me = await actor();
  if (!me) return DENIED;
  if (!id.safeParse(blockId).success) return INVALID;
  const r = await openLeftoverNights(me, blockId);
  refresh();
  return r;
}

/** Guest messages and reviews of one villa, for directors and administrators. */
export async function setVillaMessagesAction(input: { villaId: string; on: boolean }): Promise<Result> {
  const me = await actor();
  const ctx = await getCurrentUserContext();
  if (!me || !ctx.roles.some((r) => r === "super_admin" || r === "director")) {
    return { ok: false, error: "Only a director or administrator can change this." };
  }
  const p = z.object({ villaId: id, on: z.boolean() }).safeParse(input);
  if (!p.success) return INVALID;
  if (!(await getWorkTools(me.organizationId)).guestInbox) return { ok: false, error: "The guest inbox is not switched on for your company." };
  const r = await setMessages(me, p.data.villaId, p.data.on);
  refresh();
  return r;
}
