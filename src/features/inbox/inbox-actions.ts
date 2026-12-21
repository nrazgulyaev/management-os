"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireInternalUser, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { postConciergeStaffReplyAction } from "@/features/guest-ai-concierge/cabinet-actions";
import { postMgmtThreadReplyAction } from "@/features/owner-portal/mgmt-thread-actions";
import { createStaffMessageInThread } from "@/features/direct-booking/guest-messages";
import { inboxAccess } from "./inbox-access";
import { INBOX_KINDS, snoozeUntil, type InboxKind } from "./inbox-pure";
import { conversationInOrg, getInboxItem, loadTimeline } from "./inbox-queries";
import { replyInfo, sendThreadReply, type ReplyInfo } from "./inbox-reply";
import { clearNativeUnread, insertNote, setAssignee, setStatus, touchRead, userInOrg } from "./inbox-store";

/**
 * Management unified inbox actions. Every export is a public RPC: the organization comes ONLY from
 * requireOrgId(); the (kind, id) pair is re-verified against that org before any read or write; user
 * ids (assignee) are re-checked to be in the org. Result types are plain JSON (dates as ISO strings).
 */

const kindSchema = z.enum(INBOX_KINDS as unknown as [InboxKind, ...InboxKind[]]);
const idSchema = z.string().uuid();
const target = z.object({ kind: kindSchema, id: idSchema });

type Fail = { ok: false; error: string };
const NOT_FOUND: Fail = { ok: false, error: "Conversation not found." };
const FORBIDDEN: Fail = { ok: false, error: "Your role cannot use this channel." };

export interface TimelineEntryDto {
  id: string;
  at: string;
  from: "guest" | "staff" | "ai" | "owner" | "system" | "note";
  authorName: string | null;
  text: string;
  deliveryStatus: string | null;
  channel: string | null;
}
export interface ConversationDetail {
  key: string;
  kind: InboxKind;
  id: string;
  channel: string;
  title: string;
  personName: string | null;
  bookingId: string | null;
  bookingCode: string | null;
  villaName: string | null;
  status: "open" | "snoozed" | "closed";
  snoozedUntil: string | null;
  assignedToUserId: string | null;
  assignedToName: string | null;
  timeline: TimelineEntryDto[];
  reply: ReplyInfo;
}

async function gate(
  raw: unknown,
  need: "read" | "write",
): Promise<{ ok: true; org: string; kind: InboxKind; id: string; userId: string | null } | Fail> {
  const ctx = await requireInternalUser();
  const p = target.safeParse(raw);
  if (!p.success) return { ok: false, error: "Invalid request." };
  const acc = await inboxAccess();
  if (!(need === "read" ? acc.read : acc.write).includes(p.data.kind)) return FORBIDDEN;
  const org = await requireOrgId();
  if (!(await conversationInOrg(org, p.data.kind, p.data.id))) return NOT_FOUND;
  return { ok: true, org, kind: p.data.kind, id: p.data.id, userId: ctx.appUser?.id ?? null };
}

/** Open a conversation: returns the merged timeline and marks it read. */
export async function loadConversationAction(input: { kind: string; id: string }): Promise<{ ok: true; detail: ConversationDetail } | Fail> {
  const g = await gate(input, "read");
  if (!g.ok) return g;
  const item = await getInboxItem(g.org, g.kind, g.id);
  if (!item) return NOT_FOUND;
  await touchRead(g.org, g.kind, g.id);
  await clearNativeUnread(g.org, g.kind, g.id);
  const acc = await inboxAccess();
  const [timeline, reply] = await Promise.all([
    loadTimeline(g.org, g.kind, g.id),
    replyInfo(g.org, g.kind, g.id, acc.write.includes(g.kind)),
  ]);
  return {
    ok: true,
    detail: {
      key: item.key,
      kind: item.kind,
      id: item.id,
      channel: item.channel,
      title: item.title,
      personName: item.personName,
      bookingId: item.bookingId,
      bookingCode: item.bookingCode,
      villaName: item.villaName,
      status: item.status,
      snoozedUntil: item.snoozedUntil ? item.snoozedUntil.toISOString() : null,
      assignedToUserId: item.assignedToUserId,
      assignedToName: item.assignedToName,
      timeline: timeline.map((e) => ({
        id: e.id,
        at: e.at.toISOString(),
        from: e.from,
        authorName: e.authorName,
        text: e.text,
        deliveryStatus: e.deliveryStatus ?? null,
        channel: e.channel ?? null,
      })),
      reply,
    },
  };
}

export async function assignConversationAction(input: { kind: string; id: string; userId: string | null }): Promise<{ ok: true } | Fail> {
  const g = await gate(input, "write");
  if (!g.ok) return g;
  const uid = z.string().uuid().nullable().safeParse((input as { userId?: unknown }).userId ?? null);
  if (!uid.success) return { ok: false, error: "Invalid assignee." };
  if (uid.data && !(await userInOrg(g.org, uid.data))) return { ok: false, error: "Assignee not found in your organization." };
  await setAssignee(g.org, g.kind, g.id, uid.data);
  await recordAuditEvent({
    organizationId: g.org,
    actorUserId: g.userId,
    action: "inbox.assign",
    entityType: "inbox_conversation",
    entityId: g.id,
    metadata: { kind: g.kind, assignee: uid.data },
  });
  revalidatePath("/dashboard/inbox");
  return { ok: true };
}

const statusInput = z.object({
  status: z.enum(["open", "snoozed", "closed"]),
  snooze: z.enum(["1h", "4h", "tomorrow", "3d"]).optional(),
});

export async function setConversationStatusAction(input: {
  kind: string; id: string; status: string; snooze?: string;
}): Promise<{ ok: true } | Fail> {
  const g = await gate(input, "write");
  if (!g.ok) return g;
  const p = statusInput.safeParse({ status: input.status, snooze: input.snooze });
  if (!p.success) return { ok: false, error: "Invalid status." };
  if (p.data.status === "snoozed" && !p.data.snooze) return { ok: false, error: "Pick how long to snooze." };
  const until = p.data.status === "snoozed" ? snoozeUntil(p.data.snooze!, new Date()) : null;
  await setStatus(g.org, g.kind, g.id, p.data.status, until);
  await recordAuditEvent({
    organizationId: g.org,
    actorUserId: g.userId,
    action: "inbox.status",
    entityType: "inbox_conversation",
    entityId: g.id,
    metadata: { kind: g.kind, status: p.data.status, snoozedUntil: until ? until.toISOString() : null },
  });
  revalidatePath("/dashboard/inbox");
  return { ok: true };
}

export async function addConversationNoteAction(input: { kind: string; id: string; body: string }): Promise<{ ok: true } | Fail> {
  const g = await gate(input, "write");
  if (!g.ok) return g;
  const body = z.string().trim().min(1, "Write a note.").max(2000).safeParse(input.body);
  if (!body.success) return { ok: false, error: body.error.issues[0]?.message ?? "Write a note." };
  const noteId = await insertNote(g.org, g.kind, g.id, g.userId, body.data);
  await recordAuditEvent({
    organizationId: g.org,
    actorUserId: g.userId,
    action: "inbox.note",
    entityType: "inbox_conversation",
    entityId: g.id,
    metadata: { kind: g.kind, noteId },
  });
  return { ok: true };
}

/** Reply through the source channel's EXISTING send path. Never delivers when the channel is not connected. */
export async function replyToConversationAction(input: { kind: string; id: string; text: string }): Promise<{ ok: true } | Fail> {
  const g = await gate(input, "write");
  if (!g.ok) return g;
  const text = z.string().trim().min(1, "Type a reply.").max(2000).safeParse(input.text);
  if (!text.success) return { ok: false, error: text.error.issues[0]?.message ?? "Type a reply." };

  let result: { ok: true } | Fail;
  if (g.kind === "thread") {
    const r = await sendThreadReply(g.org, g.id, text.data, g.userId);
    result = r.ok ? { ok: true } : { ok: false, error: r.error };
  } else if (g.kind === "concierge") {
    const r = await postConciergeStaffReplyAction(g.id, text.data);
    result = r.ok ? { ok: true } : { ok: false, error: r.error };
  } else if (g.kind === "owner") {
    const r = await postMgmtThreadReplyAction(g.id, text.data);
    result = r.ok ? { ok: true } : { ok: false, error: r.error };
  } else {
    await requirePermission("direct_booking.guest_messages.write");
    const out = await createStaffMessageInThread(g.id, text.data, "guest_visible", g.userId, g.org);
    result = out.ok ? { ok: true } : { ok: false, error: out.reason ?? "Reply failed." };
    if (out.ok) {
      await recordAuditEvent({
        organizationId: g.org,
        actorUserId: g.userId,
        action: "direct_booking.guest_message.staff_reply",
        entityType: "direct_booking_guest_message",
        entityId: out.messageId ?? null,
      });
    }
  }
  if (result.ok) {
    await touchRead(g.org, g.kind, g.id);
    revalidatePath("/dashboard/inbox");
  }
  return result;
}
