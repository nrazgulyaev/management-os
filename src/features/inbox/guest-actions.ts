"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, requireDb, rowsOf } from "@/lib/db/client";
import { conversationMessages, conversationThreads, messageTemplates, MESSAGING_CHANNELS, orgMessagingSettings } from "@/lib/db/schema/messaging";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentUserContext, hasPermission, requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools } from "@/features/workspace/tools";
import { createOperationTaskAction } from "@/features/operations/actions";
import { setAutoReplies, setVillaTopic } from "@/features/guest-replies/auto-reply";
import { draftReply, type ReplyDraft } from "@/features/guest-replies/draft";
import { TOPICS } from "@/features/guest-replies/topics-pure";
import { cancelScheduled, queueMessage, retryMessage } from "@/lib/messaging/outgoing";
import { inboxAccess } from "./inbox-access";
import { gate, NOT_FOUND, type Fail } from "./inbox-gate";
import { getInboxItem, listStaff } from "./inbox-queries";
import { insertNote, touchRead, userInOrg } from "./inbox-store";
import { knownSecrets, linkCandidates, listSavedReplies, replyValues, teamLanguage, threadMessage, type LinkCandidate, type SavedReply } from "./guest-queries";
import { AI_OFF, aiReady, translate } from "./translate";
import { hasBraces, LANGUAGES, parseBaliTime, proposeTask, renderSavedReply, sendTimeProblem, unknownField } from "./guest-pure";

/** Guest inbox actions. Every export is a public endpoint: switch, permission, company and input in each. */

const OFF: Fail = { ok: false, error: "The guest inbox is not switched on for your company." };
const DENIED: Fail = { ok: false, error: "You don't have permission to do this." };
const INVALID: Fail = { ok: false, error: "Please check what you entered." };
const uuid = z.string().uuid();
const body = z.string().trim().min(1, "Type a reply.").max(2000, "A message can be at most 2000 characters.");

const refresh = () => revalidatePath("/dashboard/inbox", "layout");

/** A messaging conversation of this company, with the guest inbox on. */
async function threadGate(id: unknown, need: "read" | "write") {
  const g = await gate({ kind: "thread", id }, need);
  if (!g.ok) return g;
  return (await getWorkTools(g.org)).guestInbox ? g : OFF;
}

export async function draftReplyAction(input: { threadId: string }): Promise<{ ok: true; reply: ReplyDraft } | Fail> {
  const g = await threadGate(input.threadId, "write");
  if (!g.ok) return g;
  if (!aiReady()) return { ok: false, error: AI_OFF };
  return draftReply(g.org, g.id);
}

const sendInput = z.object({
  text: body,
  /** Bali time from the date field. Absent = now. */
  sendAt: z.string().max(20).nullish(),
  language: z.string().max(12).nullish(),
  original: z.object({ text: body, language: z.string().max(12) }).nullish(),
});

export async function queueReplyAction(input: {
  threadId: string;
  text: string;
  sendAt?: string | null;
  language?: string | null;
  original?: { text: string; language: string } | null;
}): Promise<{ ok: true; state: "queued" | "sent" | "scheduled" } | Fail> {
  const g = await threadGate(input.threadId, "write");
  if (!g.ok) return g;
  const p = sendInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Type a reply." };
  if (hasBraces(p.data.text)) return { ok: false, error: "The text still has a {{field}} in it. Replace it before sending." };
  let sendAfter: Date | null = null;
  if (p.data.sendAt) {
    sendAfter = parseBaliTime(p.data.sendAt);
    const problem = sendTimeProblem(sendAfter);
    if (problem) return { ok: false, error: problem };
  }
  const r = await queueMessage({
    organizationId: g.org,
    threadId: g.id,
    text: p.data.text,
    senderUserId: g.userId,
    sendAfter,
    language: p.data.language,
    original: p.data.original,
  });
  refresh();
  if (!r.ok) return r;
  await touchRead(g.org, g.kind, g.id);
  await recordAuditEvent({
    organizationId: g.org,
    actorUserId: g.userId,
    action: "inbox.reply",
    entityType: "conversation_message",
    entityId: r.messageId,
    metadata: { threadId: g.id, state: r.state, sendAfter: sendAfter?.toISOString() ?? null },
  });
  return { ok: true, state: r.state };
}

async function messageGate(input: { threadId: string; messageId: string }) {
  const g = await threadGate(input.threadId, "write");
  if (!g.ok) return g;
  const id = uuid.safeParse(input.messageId);
  const message = id.success ? await threadMessage(g.org, g.id, id.data) : null;
  return message ? { ...g, message } : NOT_FOUND;
}

export async function cancelScheduledAction(input: { threadId: string; messageId: string }): Promise<{ ok: true } | Fail> {
  const g = await messageGate(input);
  if (!g.ok) return g;
  const done = await cancelScheduled(g.org, g.message.id);
  refresh();
  if (!done) return { ok: false, error: "Too late: this message is already on its way." };
  await recordAuditEvent({ organizationId: g.org, actorUserId: g.userId, action: "inbox.reply.cancel", entityType: "conversation_message", entityId: g.message.id });
  return { ok: true };
}

export async function retryMessageAction(input: { threadId: string; messageId: string }): Promise<{ ok: true } | Fail> {
  const g = await messageGate(input);
  if (!g.ok) return g;
  const r = await retryMessage(g.org, g.message.id);
  refresh();
  if (!r.ok) return r;
  await recordAuditEvent({ organizationId: g.org, actorUserId: g.userId, action: "inbox.reply.retry", entityType: "conversation_message", entityId: g.message.id });
  return { ok: true };
}

/** A guest's message in the team's language. Kept beside the original. */
export async function translateMessageAction(input: { threadId: string; messageId: string }): Promise<{ ok: true; same: boolean } | Fail> {
  const g = await messageGate(input);
  if (!g.ok) return g;
  const m = g.message;
  if (m.direction !== "inbound" || m.content_type === "system" || !m.text) return { ok: false, error: "Only a guest's message is translated." };
  const to = await teamLanguage(g.org);
  if (m.translated_text && m.translated_language === to) return { ok: true, same: false };
  if (!aiReady()) return { ok: false, error: AI_OFF };
  const item = await getInboxItem(g.org, "thread", g.id);
  const r = await translate(m.text, to, { from: "guest", knownSecrets: await knownSecrets(g.org, item?.villaId ?? null) });
  if (!r.ok) return r;
  const same = r.from === to;
  await requireDb()
    .update(conversationMessages)
    .set({ language: r.from || null, ...(same ? {} : { translatedText: r.text, translatedLanguage: to }) })
    .where(and(eq(conversationMessages.id, m.id), eq(conversationMessages.organizationId, g.org)));
  await recordAuditEvent({ organizationId: g.org, actorUserId: g.userId, action: "inbox.translate", entityType: "conversation_message", entityId: m.id, metadata: { to } });
  return { ok: true, same };
}

/** What the person typed, in the guest's language, to be read before it is sent. Nothing is stored. */
export async function translateReplyAction(input: { threadId: string; text: string; to: string }): Promise<{ ok: true; text: string } | Fail> {
  const g = await threadGate(input.threadId, "write");
  if (!g.ok) return g;
  const text = body.safeParse(input.text);
  if (!text.success) return { ok: false, error: text.error.issues[0]?.message ?? "Type a reply." };
  if (!aiReady()) return { ok: false, error: AI_OFF };
  const item = await getInboxItem(g.org, "thread", g.id);
  const r = await translate(text.data, String(input.to), { from: "us", knownSecrets: await knownSecrets(g.org, item?.villaId ?? null) });
  if (!r.ok) return r;
  return r.text.length > 2000 ? { ok: false, error: "The translation is longer than 2000 characters. Shorten the text." } : { ok: true, text: r.text };
}

// --------------------------------------------------------------------------------------------
// Linking a booking
// --------------------------------------------------------------------------------------------

export async function listLinkCandidatesAction(input: { threadId: string }): Promise<{ ok: true; bookings: LinkCandidate[] } | Fail> {
  const g = await threadGate(input.threadId, "write");
  if (!g.ok) return g;
  return { ok: true, bookings: await linkCandidates(g.org, g.id) };
}

export async function linkBookingAction(input: { threadId: string; bookingId: string }): Promise<{ ok: true } | Fail> {
  const g = await threadGate(input.threadId, "write");
  if (!g.ok) return g;
  const booking = (await linkCandidates(g.org, g.id)).find((b) => b.id === input.bookingId);
  if (!booking) return { ok: false, error: "This booking cannot be linked to this conversation." };
  const linked = await requireDb()
    .update(conversationThreads)
    .set({ bookingId: booking.id, villaId: sql`coalesce(${conversationThreads.villaId}, (select villa_id from bookings where id = ${booking.id}))`, updatedAt: new Date() })
    .where(and(eq(conversationThreads.id, g.id), eq(conversationThreads.organizationId, g.org), isNull(conversationThreads.bookingId)))
    .returning({ id: conversationThreads.id });
  if (linked.length === 0) return { ok: false, error: "The conversation already has a booking." };
  await recordAuditEvent({
    organizationId: g.org,
    actorUserId: g.userId,
    action: "inbox.link_booking",
    entityType: "conversation_thread",
    entityId: g.id,
    after: { bookingId: booking.id },
  });
  refresh();
  return { ok: true };
}

// --------------------------------------------------------------------------------------------
// Saved replies
// --------------------------------------------------------------------------------------------

export async function listSavedRepliesAction(input: { threadId: string }): Promise<{ ok: true; replies: SavedReply[] } | Fail> {
  const g = await threadGate(input.threadId, "read");
  if (!g.ok) return g;
  const item = await getInboxItem(g.org, "thread", g.id);
  return { ok: true, replies: await listSavedReplies(g.org, item?.channel) };
}

export async function renderSavedReplyAction(input: { threadId: string; templateId: string }): Promise<{ ok: true; text: string } | Fail> {
  const g = await threadGate(input.threadId, "read");
  if (!g.ok) return g;
  const item = await getInboxItem(g.org, "thread", g.id);
  if (!item) return NOT_FOUND;
  const reply = (await listSavedReplies(g.org, item.channel)).find((r) => r.id === input.templateId);
  if (!reply) return { ok: false, error: "This saved reply is no longer there." };
  return renderSavedReply(reply.text, await replyValues(g.org, item));
}

/** Saved replies belong to the company: any staff member who answers guests may keep them. */
async function replyWriter() {
  const ctx = await requireInternalUser();
  if (!(await inboxAccess()).write.includes("thread")) return DENIED;
  const org = await requireOrgId();
  if (!(await getWorkTools(org)).guestInbox) return OFF;
  return { ok: true as const, org, userId: ctx.appUser?.id ?? null };
}

const replyInput = z.object({
  templateId: uuid.nullish(),
  name: z.string().trim().min(1, "Give it a name.").max(120),
  text: z.string().trim().min(1, "Write the reply.").max(2000),
});

export async function saveSavedReplyAction(input: { templateId?: string | null; name: string; text: string }): Promise<{ ok: true } | Fail> {
  const w = await replyWriter();
  if (!w.ok) return w;
  const p = replyInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? INVALID.error };
  const unknown = unknownField(p.data.text);
  if (unknown) return { ok: false, error: `There is no field called ${unknown}.` };
  const db = requireDb();
  let id = p.data.templateId ?? null;
  if (id) {
    const mine = and(eq(messageTemplates.id, id), eq(messageTemplates.organizationId, w.org));
    const [row] = await db.select({ content: messageTemplates.contentPerChannel }).from(messageTemplates).where(mine);
    if (!row) return { ok: false, error: "This saved reply is no longer there." };
    const content = (row.content ?? {}) as Record<string, string>;
    const key = "any" in content ? "any" : (Object.keys(content)[0] ?? "any");
    await db.update(messageTemplates).set({ name: p.data.name, contentPerChannel: { ...content, [key]: p.data.text }, updatedAt: new Date() }).where(mine);
  } else {
    const [row] = await db
      .insert(messageTemplates)
      .values({
        organizationId: w.org,
        code: `reply_${randomUUID().slice(0, 8)}`,
        name: p.data.name,
        supportedChannels: MESSAGING_CHANNELS.filter((c) => c !== "internal_note"),
        contentPerChannel: { any: p.data.text },
        status: "active",
      })
      .returning({ id: messageTemplates.id });
    id = row.id;
  }
  await recordAuditEvent({ organizationId: w.org, actorUserId: w.userId, action: "inbox.saved_reply.save", entityType: "message_template", entityId: id });
  return { ok: true };
}

export async function archiveSavedReplyAction(input: { templateId: string }): Promise<{ ok: true } | Fail> {
  const w = await replyWriter();
  if (!w.ok) return w;
  const id = uuid.safeParse(input.templateId);
  if (!id.success) return INVALID;
  const done = await requireDb()
    .update(messageTemplates)
    .set({ status: "archived", updatedAt: new Date() })
    .where(and(eq(messageTemplates.id, id.data), eq(messageTemplates.organizationId, w.org)))
    .returning({ id: messageTemplates.id });
  if (done.length === 0) return { ok: false, error: "This saved reply is no longer there." };
  await recordAuditEvent({ organizationId: w.org, actorUserId: w.userId, action: "inbox.saved_reply.archive", entityType: "message_template", entityId: id.data });
  return { ok: true };
}

// --------------------------------------------------------------------------------------------
// Task from a message
// --------------------------------------------------------------------------------------------

export interface TaskProposal {
  category: string;
  priority: string;
  title: string;
  villaId: string | null;
  villas: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  /** Who last did this kind of work at this villa. */
  assigneeId: string | null;
  /** Open tasks of the same villa and kind, so the same thing is not ordered twice. */
  similar: { id: string; title: string; status: string; villaId: string; category: string }[];
}

async function taskGate(input: { threadId: string; messageId: string }) {
  const g = await messageGate(input);
  if (!g.ok) return g;
  return hasPermission(await getCurrentUserContext(), "operations.write") ? g : DENIED;
}

const OPEN_TASK = sql`status in ('open', 'scheduled', 'in_progress', 'blocked')`;

export async function proposeTaskAction(input: { threadId: string; messageId: string }): Promise<{ ok: true; proposal: TaskProposal } | Fail> {
  const g = await taskGate(input);
  if (!g.ok) return g;
  const item = await getInboxItem(g.org, "thread", g.id);
  const p = proposeTask(g.message.text ?? "");
  const db = requireDb();
  const [villas, similar, staff] = await Promise.all([
    db.execute(sql`
      select v.id::text as id, coalesce(v.name, v.unit_code) as name from villas v join projects p on p.id = v.project_id
       where p.organization_id = ${g.org} order by 2 limit 300`),
    db.execute(sql`
      select id::text as id, title, status, villa_id::text as "villaId", category from operation_tasks
       where organization_id = ${g.org} and ${OPEN_TASK} and villa_id is not null order by created_at desc limit 300`),
    listStaff(g.org),
  ]);
  const villaId = item?.villaId ?? null;
  const [last] = villaId
    ? rowsOf<{ id: string }>(
        await db.execute(sql`
          select assigned_to::text as id from operation_tasks
           where organization_id = ${g.org} and villa_id = ${villaId} and category = ${p.category} and assigned_to is not null
           order by created_at desc limit 1`),
      )
    : [];
  return {
    ok: true,
    proposal: {
      ...p,
      villaId,
      villas: rowsOf<{ id: string; name: string }>(villas),
      staff,
      assigneeId: staff.some((s) => s.id === last?.id) ? last!.id : null,
      similar: rowsOf<TaskProposal["similar"][number]>(similar),
    },
  };
}

const taskInput = z.object({
  title: z.string().trim().min(2, "Give the task a title.").max(200),
  category: z.enum(["housekeeping", "maintenance", "guest_request", "procurement"]),
  priority: z.enum(["low", "normal", "high", "urgent"]),
  villaId: uuid,
  assignedTo: uuid.nullish(),
});

export async function createTaskFromMessageAction(input: {
  threadId: string;
  messageId: string;
  title: string;
  category: string;
  priority: string;
  villaId: string;
  assignedTo?: string | null;
}): Promise<{ ok: true; taskId: string } | Fail> {
  const g = await taskGate(input);
  if (!g.ok) return g;
  const p = taskInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.path[0] === "villaId" ? "Choose a villa." : (p.error.issues[0]?.message ?? INVALID.error) };
  if (p.data.assignedTo && !(await userInOrg(g.org, p.data.assignedTo))) return { ok: false, error: "Assignee not found in your organization." };
  const item = await getInboxItem(g.org, "thread", g.id);
  const form = new FormData();
  form.set("title", p.data.title);
  form.set("category", p.data.category);
  form.set("priority", p.data.priority);
  form.set("villaId", p.data.villaId);
  form.set("source", "guest");
  if (p.data.assignedTo) form.set("assignedTo", p.data.assignedTo);
  if (item?.bookingId && item.villaId === p.data.villaId) form.set("bookingId", item.bookingId);
  if (g.message.text) form.set("description", g.message.text.slice(0, 2000));
  form.set("internalNotes", `From the conversation: /dashboard/inbox?c=thread:${g.id}`);
  const made = await createOperationTaskAction(null, form);
  if (!made.ok) return { ok: false, error: made.error };
  const taskId = made.redirectTo!.split("/").pop()!;
  await insertNote(g.org, "thread", g.id, g.userId, `Task created: ${p.data.title} (/dashboard/operations/tasks/${taskId})`);
  await recordAuditEvent({
    organizationId: g.org,
    actorUserId: g.userId,
    action: "inbox.task",
    entityType: "operation_task",
    entityId: taskId,
    metadata: { threadId: g.id, messageId: g.message.id },
  });
  refresh();
  return { ok: true, taskId };
}

// --------------------------------------------------------------------------------------------
// Automatic answers and the team's language
// --------------------------------------------------------------------------------------------

async function settingsGate() {
  const ctx = await requireInternalUser();
  if (!hasPermission(ctx, "channels.write")) return DENIED;
  const org = await requireOrgId();
  if (!getDb() || !(await getWorkTools(org)).guestInbox) return OFF;
  return { ok: true as const, org, userId: ctx.appUser?.id ?? null };
}

export async function setAutoRepliesAction(input: { on: boolean }): Promise<{ ok: true } | Fail> {
  const g = await settingsGate();
  if (!g.ok) return g;
  if (typeof input.on !== "boolean") return INVALID;
  await setAutoReplies(g.org, input.on, g.userId);
  refresh();
  return { ok: true };
}

export async function setVillaTopicAction(input: { villaId: string; topic: string; on: boolean }): Promise<{ ok: true } | Fail> {
  const g = await settingsGate();
  if (!g.ok) return g;
  const p = z.object({ villaId: uuid, topic: z.enum(TOPICS as unknown as [(typeof TOPICS)[number], ...(typeof TOPICS)[number][]]), on: z.boolean() }).safeParse(input);
  if (!p.success) return INVALID;
  if (!(await setVillaTopic(g.org, p.data.villaId, p.data.topic, p.data.on, g.userId))) return { ok: false, error: "Villa not found." };
  refresh();
  return { ok: true };
}

export async function setReadStayTimesAction(input: { on: boolean }): Promise<{ ok: true } | Fail> {
  const g = await settingsGate();
  if (!g.ok) return g;
  if (typeof input.on !== "boolean") return INVALID;
  await requireDb()
    .insert(orgMessagingSettings)
    .values({ organizationId: g.org, readStayTimes: input.on, updatedBy: g.userId })
    .onConflictDoUpdate({ target: orgMessagingSettings.organizationId, set: { readStayTimes: input.on, updatedBy: g.userId, updatedAt: new Date() } });
  await recordAuditEvent({ organizationId: g.org, actorUserId: g.userId, action: input.on ? "stay_times.read_on" : "stay_times.read_off", entityType: "organization", entityId: g.org });
  refresh();
  return { ok: true };
}

export async function setTeamLanguageAction(input: { language: string }): Promise<{ ok: true } | Fail> {
  const g = await settingsGate();
  if (!g.ok) return g;
  if (!Object.hasOwn(LANGUAGES, input.language)) return INVALID;
  await requireDb()
    .insert(orgMessagingSettings)
    .values({ organizationId: g.org, teamLanguage: input.language, updatedBy: g.userId })
    .onConflictDoUpdate({ target: orgMessagingSettings.organizationId, set: { teamLanguage: input.language, updatedBy: g.userId, updatedAt: new Date() } });
  await recordAuditEvent({ organizationId: g.org, actorUserId: g.userId, action: "inbox.team_language", entityType: "organization", entityId: g.org, after: { language: input.language } });
  refresh();
  return { ok: true };
}
