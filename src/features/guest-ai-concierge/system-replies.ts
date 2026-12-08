import "server-only";

/**
 * System status replies appended by acknowledge / resolve transitions.
 * Server-only: moved out of the "use server" replies-actions module, where
 * this export was a public RPC that could post a guest-visible reply into
 * any handoff by id without auth. Callers are already-authorised actions.
 */

import { and, eq, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  guestAiHandoffReplies,
  guestAiHandoffs,
} from "@/lib/db/schema/guest-ai-concierge";
import { buildSystemStatusReply, type HandoffStatus } from "./replies-pure";

export async function appendSystemStatusReply(args: {
  handoffId: string;
  status: HandoffStatus;
  actorLabel: string | null;
  actorAppUserId: string | null;
  serviceRequestId: string | null;
  /** Caller's resolved org — the handoff must belong to it (or be legacy
   *  org-less, the same rule the acknowledge/resolve actions apply). */
  organizationId: string;
}): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const handoffInOrg = and(
    eq(guestAiHandoffs.id, args.handoffId),
    or(
      eq(guestAiHandoffs.organizationId, args.organizationId),
      isNull(guestAiHandoffs.organizationId),
    ),
  );
  const [owned] = await db
    .select({ id: guestAiHandoffs.id })
    .from(guestAiHandoffs)
    .where(handoffInOrg)
    .limit(1);
  if (!owned) return null;
  const draft = buildSystemStatusReply(args.status, args.actorLabel);
  const [row] = await db
    .insert(guestAiHandoffReplies)
    .values({
      handoffId: args.handoffId,
      serviceRequestId: args.serviceRequestId,
      authorType: "system",
      authorAppUserId: args.actorAppUserId,
      visibility: "guest_visible",
      body: draft.body,
      bodyRedacted: draft.bodyRedacted,
      replyType: draft.replyType,
      statusSnapshot: draft.statusSnapshot,
    })
    .returning({ id: guestAiHandoffReplies.id });
  await db
    .update(guestAiHandoffs)
    .set({
      lastStaffReplyAt: new Date(),
      guestUnreadCount: sql`${guestAiHandoffs.guestUnreadCount} + 1`,
    })
    .where(handoffInOrg);
  return row?.id ?? null;
}
