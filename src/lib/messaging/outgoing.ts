import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { conversationMessages, conversationThreads, isPlatformChannel, type MessagingChannel } from "@/lib/db/schema/messaging";
import { enqueueMessage, whyNotSendable } from "@/lib/channel-manager/delivery/messages";
import { logger } from "@/lib/observability/logger";
import { loadOrgMessagingCredentials } from "./org-credentials";
import { sendOutboundMessage } from "./service";

/**
 * One way out for every conversation: now or at a set time, by a person, an
 * automation or an automatic answer. Platform messages go through the channel
 * outbox; the other channels through their own provider.
 */

export interface OutgoingMessage {
  organizationId: string;
  threadId: string;
  text: string;
  senderUserId?: string | null;
  origin?: "automation" | "auto_reply" | null;
  /** Absent or past = now. */
  sendAfter?: Date | null;
  /** The language of `text`, and what the person typed before it was translated. */
  language?: string | null;
  original?: { text: string; language: string } | null;
}

export type QueueResult = { ok: true; messageId: string; state: "queued" | "sent" | "scheduled" } | { ok: false; error: string };

const SENDABLE: readonly string[] = ["whatsapp", "telegram", "instagram", "facebook_messenger", "email", "sms"];
const LOST_AFTER_MINUTES = 10;

interface Target {
  channel: string;
  recipient: string | null;
  subject: string | null;
  villaId: string | null;
  salesTypeId: string | null;
}

async function targetOf(organizationId: string, threadId: string): Promise<Target | null> {
  const [r] = rowsOf<{ channel: string | null; recipient: string | null; subject: string | null; villa_id: string | null; sales_type_id: string | null }>(
    await requireDb().execute(sql`
      select coalesce(case when t.external_thread_id is not null then t.primary_channel end, i.channel, t.primary_channel, t.channels_used[1]) as channel,
             coalesce(t.external_identifiers ->> coalesce(i.channel, t.primary_channel, t.channels_used[1]), i.sender_external_id) as recipient,
             t.subject, t.villa_id, t.sales_type_id
        from conversation_threads t
        left join lateral (
          select m.channel, m.sender_external_id from conversation_messages m
           where m.thread_id = t.id and m.organization_id = ${organizationId} and m.direction = 'inbound'
           order by coalesce(m.received_at, m.created_at) desc limit 1) i on true
       where t.id = ${threadId} and t.organization_id = ${organizationId}`),
  );
  return r?.channel ? { channel: r.channel, recipient: r.recipient, subject: r.subject, villaId: r.villa_id, salesTypeId: r.sales_type_id } : null;
}

/** Null = a message can leave. Otherwise what stops it, in plain words. */
export async function whyNotOutgoing(organizationId: string, threadId: string): Promise<string | null> {
  const t = await targetOf(organizationId, threadId);
  if (!t) return "This conversation cannot be answered here.";
  if (isPlatformChannel(t.channel)) return whyNotSendable(organizationId, t);
  if (!SENDABLE.includes(t.channel)) return "This conversation cannot be answered here.";
  if (!t.recipient) return "No address is stored for this contact.";
  if (!(await loadOrgMessagingCredentials(organizationId, t.channel as MessagingChannel))) return "This channel is not connected, so the message was not sent.";
  return null;
}

export async function queueMessage(m: OutgoingMessage): Promise<QueueResult> {
  const target = await targetOf(m.organizationId, m.threadId);
  const blocked = await whyNotOutgoing(m.organizationId, m.threadId);
  if (!target || blocked) return { ok: false, error: blocked ?? "This conversation cannot be answered here." };
  const later = m.sendAfter && m.sendAfter.getTime() > Date.now();
  const platform = isPlatformChannel(target.channel);
  const row = {
    organizationId: m.organizationId,
    threadId: m.threadId,
    channel: target.channel,
    direction: "outbound",
    senderUserId: m.senderUserId ?? null,
    recipientExternalId: target.recipient,
    contentText: m.text,
    origin: m.origin ?? null,
    language: m.language ?? null,
    translatedText: m.original?.text ?? null,
    translatedLanguage: m.original?.language ?? null,
    status: later ? "scheduled" : "pending",
    sendAfter: later ? m.sendAfter : null,
  };
  const messageId = await requireDb().transaction(async (tx) => {
    const [r] = await tx.insert(conversationMessages).values(row).returning({ id: conversationMessages.id });
    if (!later && platform) await enqueueMessage(tx, r.id);
    return r.id;
  });
  if (later) return { ok: true, messageId, state: "scheduled" };
  if (platform) return { ok: true, messageId, state: "queued" };
  const sent = await sendStored(messageId);
  return sent.ok ? { ok: true, messageId, state: "sent" } : { ok: false, error: sent.error ?? "Sending failed." };
}

/** A stored message of a channel with its own provider. */
async function sendStored(messageId: string): Promise<{ ok: boolean; error?: string }> {
  const [m] = await requireDb()
    .select({ m: conversationMessages, subject: conversationThreads.subject })
    .from(conversationMessages)
    .innerJoin(conversationThreads, eq(conversationThreads.id, conversationMessages.threadId))
    .where(eq(conversationMessages.id, messageId));
  const channel = m.m.channel as MessagingChannel;
  return sendOutboundMessage({
    organizationId: m.m.organizationId,
    threadId: m.m.threadId,
    messageId,
    channel,
    credentials: await loadOrgMessagingCredentials(m.m.organizationId, channel),
    recipientExternalId: m.m.recipientExternalId ?? "",
    text: m.m.contentText ?? "",
    subject: channel === "email" ? `Re: ${m.subject ?? "Your message"}`.slice(0, 200) : undefined,
  });
}

/** Cancel before it leaves. False = too late. */
export async function cancelScheduled(organizationId: string, messageId: string): Promise<boolean> {
  const rows = await requireDb()
    .update(conversationMessages)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(conversationMessages.id, messageId), eq(conversationMessages.organizationId, organizationId), eq(conversationMessages.status, "scheduled")))
    .returning({ id: conversationMessages.id });
  return rows.length > 0;
}

/** A failed message once more, because a person asked. */
export async function retryMessage(organizationId: string, messageId: string): Promise<QueueResult> {
  const db = requireDb();
  const mine = and(eq(conversationMessages.id, messageId), eq(conversationMessages.organizationId, organizationId), eq(conversationMessages.status, "failed"));
  const [m] = await db.select().from(conversationMessages).where(mine);
  if (!m) return { ok: false, error: "This message is not waiting to be sent again." };
  const blocked = await whyNotOutgoing(organizationId, m.threadId);
  if (blocked) return { ok: false, error: blocked };
  const platform = isPlatformChannel(m.channel);
  const claimed = await db.transaction(async (tx) => {
    const [c] = await tx.update(conversationMessages).set({ status: "pending", errorMessage: null, updatedAt: new Date() }).where(mine).returning({ id: conversationMessages.id });
    // The old row keeps its place, so an attempt that did arrive is still recognised.
    if (c && platform) {
      await tx.execute(sql`
        update channel_outbox set status = 'pending', next_attempt_at = now(), finished_at = null, attempts = 1, created_at = now()
         where message_id = ${messageId} and organization_id = ${organizationId} and status = 'needs_person'`);
    }
    return c;
  });
  if (!claimed) return { ok: false, error: "Somebody is sending it already." };
  if (platform) return { ok: true, messageId, state: "queued" };
  const sent = await sendStored(messageId);
  return sent.ok ? { ok: true, messageId, state: "sent" } : { ok: false, error: sent.error ?? "Sending failed." };
}

export async function hasScheduled(): Promise<boolean> {
  return rowsOf(await requireDb().execute(sql`select 1 from conversation_messages where status = 'scheduled' and send_after <= now() limit 1`)).length > 0;
}

/** Messages whose time has come. Each is claimed first, so two workers cannot both send it. */
export async function sendScheduled(): Promise<number> {
  const db = requireDb();
  await db.execute(sql`
    update conversation_messages set status = 'failed', error_message = 'We cannot tell whether it was delivered. Check before sending it again.', updated_at = now()
     where status = 'pending' and send_after is not null and updated_at < now() - make_interval(mins => ${LOST_AFTER_MINUTES})
       and not exists (select 1 from channel_outbox o where o.message_id = conversation_messages.id)`);
  let sent = 0;
  for (let i = 0; i < 50; i++) {
    const claimed = await db.transaction(async (tx) => {
      const [m] = rowsOf<{ id: string; organization_id: string; thread_id: string; channel: string }>(
        await tx.execute(sql`
          update conversation_messages set status = 'pending', updated_at = now()
           where id = (select id from conversation_messages where status = 'scheduled' and send_after <= now() order by send_after limit 1 for update skip locked)
          returning id, organization_id, thread_id, channel`),
      );
      if (m && isPlatformChannel(m.channel)) await enqueueMessage(tx, m.id);
      return m;
    });
    if (!claimed) break;
    sent++;
    if (isPlatformChannel(claimed.channel)) continue;
    try {
      await sendStored(claimed.id);
    } catch (err) {
      logger.error("scheduled message not sent", { area: "messages.scheduled", messageId: claimed.id, error: err instanceof Error ? err.name : "unknown" });
    }
  }
  return sent;
}
