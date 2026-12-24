import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { autoReplyDecisions, orgMessagingSettings } from "@/lib/db/schema/messaging";
import { baliDate } from "@/features/availability/villa-availability";
import { recordAuditEvent } from "@/features/audit/services";
import { queueMessage } from "@/lib/messaging/outgoing";
import { answer, FACT_LABEL, isConfirmedGuest, passwordAllowed } from "./answers-pure";
import { threadContext, topicFacts } from "./facts";
import { classify, TOPIC_LABEL, type Topic } from "./topics-pure";

/**
 * Automatic answers. Off until a person turns on the master switch and a topic for a
 * villa. The answer is a fixed sentence around stored facts; AI takes no part. Every
 * message that was looked at leaves one row saying what was decided and why.
 */

export type Decision = { decision: "answered" | "to_person"; reason: string; topic: Topic | null };

/** Null = automatic answers are off for this company or villa, nothing was looked at. */
export async function considerAutoReply(messageId: string, today = baliDate()): Promise<Decision | null> {
  const db = requireDb();
  const [m] = rowsOf<{ organization_id: string; thread_id: string; villa_id: string; booking_id: string | null; text: string; content_type: string; topics: string[] | null }>(
    await db.execute(sql`
      select m.organization_id, m.thread_id, t.villa_id, t.booking_id, coalesce(m.content_text, '') as text, m.content_type,
             (select array_agg(r.topic) from auto_response_rules r
               where r.organization_id = m.organization_id and r.villa_id = t.villa_id and r.trigger_type = 'topic' and r.is_active) as topics
        from conversation_messages m
        join conversation_threads t on t.id = m.thread_id and t.organization_id = m.organization_id
        join org_work_tools w on w.organization_id = m.organization_id and w.guest_inbox
        join org_messaging_settings s on s.organization_id = m.organization_id and s.auto_replies_on
       where m.id = ${messageId} and m.direction = 'inbound' and t.villa_id is not null`),
  );
  if (!m?.topics?.length) return null;

  // One decision per message, whoever comes first. Until it is finished it reads "a person".
  const claimed = await db
    .insert(autoReplyDecisions)
    .values({
      organizationId: m.organization_id,
      inboundMessageId: messageId,
      threadId: m.thread_id,
      villaId: m.villa_id,
      bookingId: m.booking_id,
      decision: "to_person",
      reason: "The automatic answer did not finish.",
    })
    .onConflictDoNothing({ target: autoReplyDecisions.inboundMessageId })
    .returning({ id: autoReplyDecisions.id });
  if (claimed.length === 0) return null;

  const context = await threadContext(m.organization_id, m.thread_id);
  const about = classify(m.content_type === "text" ? m.text : "", context?.villa ? [context.villa.name, context.villa.code] : []);
  const topic = about.kind === "topic" ? about.topic : null;
  let sources: string[] = [];
  let replyId: string | null = null;

  const reason = await (async (): Promise<string> => {
    if (about.kind === "person") return about.reason;
    if (!context?.villa || !topic) return "The conversation is not linked to a villa.";
    if (!m.topics!.includes(topic)) return `Automatic answers about "${TOPIC_LABEL[topic]}" are off for this villa.`;
    if (context.booking && !isConfirmedGuest(context.booking, today)) return "The booking is not confirmed or is over.";
    if (topic === "address" && !context.booking) return "The exact address is given only to a guest with a confirmed booking.";
    if (topic === "wifi" && !(context.fromPlatform && passwordAllowed(context.booking, today))) {
      return "The Wi-Fi password is given only to a guest with a confirmed booking, from the day of arrival.";
    }
    const [state] = rowsOf<{ newer: boolean; repeated: boolean }>(
      await db.execute(sql`
        select exists (select 1 from conversation_messages x
                        where x.thread_id = ${m.thread_id} and x.organization_id = ${m.organization_id} and x.id <> ${messageId}
                          and x.channel <> 'internal_note' and x.content_type <> 'system' and x.status not in ('cancelled', 'scheduled')
                          and coalesce(x.received_at, x.sent_at, x.created_at) > (select received_at from conversation_messages where id = ${messageId})) as newer,
               exists (select 1 from auto_reply_decisions d
                        where d.thread_id = ${m.thread_id} and d.organization_id = ${m.organization_id} and d.decision = 'answered' and d.topic = ${topic}
                          and d.created_at > now() - interval '3 days') as repeated`),
    );
    if (state.newer) return "Somebody has already written after this message.";
    if (state.repeated) return "The guest asks about the same thing again, so the automatic answer did not help.";
    const text = answer(topic, about.language, await topicFacts(context, today));
    if (!text) return `There is no stored answer about "${TOPIC_LABEL[topic]}" for this villa.`;
    const sent = await queueMessage({ organizationId: m.organization_id, threadId: m.thread_id, text, origin: "auto_reply", language: about.language });
    if (!sent.ok) return sent.error;
    replyId = sent.messageId;
    sources = [FACT_LABEL[topic]];
    return `Answered from: ${FACT_LABEL[topic]}.`;
  })();

  const decision = replyId ? "answered" : "to_person";
  await db
    .update(autoReplyDecisions)
    .set({ decision, reason, topic, sources, replyMessageId: replyId })
    .where(eq(autoReplyDecisions.id, claimed[0].id));
  return { decision, reason, topic };
}

/** The master switch. Turning it off also holds back what has not left yet. */
export async function setAutoReplies(organizationId: string, on: boolean, userId: string | null): Promise<void> {
  await requireDb().transaction(async (tx) => {
    await tx
      .insert(orgMessagingSettings)
      .values({ organizationId, autoRepliesOn: on, updatedBy: userId })
      .onConflictDoUpdate({ target: orgMessagingSettings.organizationId, set: { autoRepliesOn: on, updatedBy: userId, updatedAt: new Date() } });
    if (on) return;
    await tx.execute(sql`
      with held as (
        delete from channel_outbox o using conversation_messages m
         where m.id = o.message_id and m.origin = 'auto_reply' and o.organization_id = ${organizationId} and o.status = 'pending' and o.attempts = 0
        returning o.message_id)
      update conversation_messages set status = 'cancelled', updated_at = now()
       where id in (select message_id from held) and organization_id = ${organizationId}`);
  });
  await recordAuditEvent({ organizationId, actorUserId: userId, action: on ? "auto_replies.on" : "auto_replies.off", entityType: "organization", entityId: organizationId });
}

/** Allow or forbid a topic for a villa of this company. */
export async function setVillaTopic(organizationId: string, villaId: string, topic: Topic, on: boolean, userId: string | null): Promise<boolean> {
  const done = rowsOf(
    await requireDb().execute(sql`
      insert into auto_response_rules (organization_id, villa_id, topic, name, channels, trigger_type, trigger_config, action_type, action_config, is_active)
      select ${organizationId}, v.id, ${topic}, ${TOPIC_LABEL[topic]} || ' · ' || v.unit_code, '{}', 'topic', '{}'::jsonb, 'answer_from_facts', '{}'::jsonb, ${on}
        from villas v join projects p on p.id = v.project_id where v.id = ${villaId} and p.organization_id = ${organizationId}
      on conflict (organization_id, villa_id, topic) where trigger_type = 'topic'
      do update set is_active = excluded.is_active, updated_at = now()
      returning id`),
  );
  if (done.length === 0) return false;
  await recordAuditEvent({ organizationId, actorUserId: userId, action: "auto_replies.topic", entityType: "villa", entityId: villaId, after: { topic, on } });
  return true;
}

export const autoRepliesOn = async (organizationId: string): Promise<boolean> =>
  (await requireDb().select({ on: orgMessagingSettings.autoRepliesOn }).from(orgMessagingSettings).where(and(eq(orgMessagingSettings.organizationId, organizationId))))[0]?.on ?? false;
