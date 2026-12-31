import "server-only";

import { and, eq, isNotNull, sql, type SQL } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { channelTransportAccounts, channelVillaLinks, type ChannelTransportAccount, type ChannelVillaLink } from "@/lib/db/schema/channel-delivery";
import { considerAutoReply } from "@/features/guest-replies/auto-reply";
import { logger } from "@/lib/observability/logger";
import { openTransport, type TransportFor } from "./accounts";
import { raiseAlert, resolveAlert } from "./alerts";
import { MAX_ATTEMPTS, retryDelayMs } from "./ranges";
import type { ChannelTransport, PlatformMessage, PlatformReview, PlatformThread } from "./transport";
import { safeErrorText, TransportError } from "./transport";

/**
 * Guest messages and reviews of the platforms, both ways.
 *
 * In: a signal or the clock says "look"; what we do not have yet is read and stored
 * once, whatever was delivered twice. Out: an outbox row per message. A message to a
 * person must not arrive twice, so an attempt without an answer is looked up on the
 * other side before it is repeated.
 */

const LEASE_SECONDS = 120;
const THREAD_PAGES = 10;
const REVIEW_PAGES = 3;
/** An answer by itself is only for a guest who is waiting now, not for history being read in. */
const FRESH_MS = 60 * 60_000;
/** Words written yesterday can be wrong today: after a long stop a person decides. */
const STALE_HOURS = 12;
const NEVER = new Date("9999-01-01T00:00:00Z");

export interface MessageTotals {
  messages: number;
  reviews: number;
}

/** Null when another worker is at it. */
export async function pullMessages(accountId: string, opts: { transportFor?: TransportFor } = {}): Promise<MessageTotals | null> {
  const db = requireDb();
  const startedAt = new Date();
  const [account] = await db
    .update(channelTransportAccounts)
    .set({ messagesLeaseUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})` })
    .where(
      and(
        eq(channelTransportAccounts.id, accountId),
        eq(channelTransportAccounts.status, "active"),
        sql`(${channelTransportAccounts.messagesLeaseUntil} is null or ${channelTransportAccounts.messagesLeaseUntil} < now())`,
      ),
    )
    .returning();
  if (!account) return null;
  const totals: MessageTotals = { messages: 0, reviews: 0 };
  const waiting: string[] = [];
  let error: string | null = null;
  try {
    const links = await db
      .select()
      .from(channelVillaLinks)
      .where(and(eq(channelVillaLinks.accountId, account.id), isNotNull(channelVillaLinks.messagesEnabledAt)));
    if (links.length === 0) return totals;
    const byProperty = new Map(links.map((l) => [l.externalPropertyId, l]));
    const transport = (opts.transportFor ?? openTransport)(account);
    await readThreads(account, transport, byProperty, totals, waiting);
    await linkBookings(account.id);
    await readReviews(account, transport, byProperty, totals);
    await resolveAlert(account.organizationId, "messages_off", account.id);
  } catch (err) {
    error = safeErrorText(err).slice(0, 500);
    logger.error("platform messages not read", { area: "channel.messages", accountId, organizationId: account.organizationId, error });
    if (err instanceof TransportError && err.kind === "unauthorized") {
      await raiseAlert({
        organizationId: account.organizationId,
        kind: "messages_off",
        key: account.id,
        title: "Guest messages from the platforms are not coming in",
        detail: "The service refused to show them. Answer guests on the platforms and ask your administrator to check that messages are switched on.",
      });
    }
  } finally {
    await db
      .update(channelTransportAccounts)
      .set({ messagesLeaseUntil: null, messagesError: error, lastMessagesAt: startedAt })
      .where(eq(channelTransportAccounts.id, accountId));
  }
  for (const id of waiting) {
    try {
      await considerAutoReply(id);
    } catch (err) {
      // No decision means no answer: the guest simply waits for a person.
      logger.error("automatic answer not decided", { area: "messages.auto_reply", messageId: id, error: safeErrorText(err) });
    }
  }
  return totals;
}

async function readThreads(
  account: ChannelTransportAccount,
  transport: ChannelTransport,
  links: Map<string, ChannelVillaLink>,
  totals: MessageTotals,
  waiting: string[],
): Promise<void> {
  const known = new Map(
    rowsOf<{ id: string; state: string | null }>(
      await requireDb().execute(sql`
        select external_thread_id as id, external_state as state from conversation_threads
         where transport_account_id = ${account.id} and organization_id = ${account.organizationId} and external_thread_id is not null`),
    ).map((r) => [r.id, r.state]),
  );
  for (let page = 1; page <= THREAD_PAGES; page++) {
    const { items, more } = await transport.listThreads(page);
    for (const t of items) {
      const link = t.propertyId ? links.get(t.propertyId) : undefined;
      if (!link || !t.channel || known.get(t.threadId) === t.state) continue;
      const fresh = await storeThread(account, link, t, await transport.listMessages(t.threadId));
      totals.messages += fresh.received;
      if (fresh.waiting) waiting.push(fresh.waiting);
    }
    if (!more) break;
  }
}

async function storeThread(
  account: ChannelTransportAccount,
  link: ChannelVillaLink,
  t: PlatformThread,
  messages: PlatformMessage[],
): Promise<{ received: number; waiting: string | null }> {
  const org = account.organizationId;
  return requireDb().transaction(async (tx) => {
    const run = async <T>(q: SQL) => rowsOf<T>(await tx.execute(q));
    // The same thread can be read by a signal and by the clock, and answered meanwhile.
    await lockThread(tx, t.threadId);
    const [thread] = await run<{ id: string }>(sql`
      insert into conversation_threads
        (organization_id, transport_account_id, external_thread_id, external_booking_id, villa_id, sales_type_id, primary_channel, channels_used, external_identifiers, subject, status)
      values (${org}, ${account.id}, ${t.threadId}, ${t.bookingId}, ${link.villaId}, ${link.salesTypeId}, ${t.channel}, array[${t.channel}::text],
              jsonb_build_object(${t.channel}::text, ${t.threadId}::text), ${t.guestName}, 'active')
      on conflict (transport_account_id, external_thread_id) where external_thread_id is not null
      do update set external_booking_id = coalesce(excluded.external_booking_id, conversation_threads.external_booking_id),
                    subject = coalesce(excluded.subject, conversation_threads.subject), updated_at = now()
      returning id`);
    let received = 0;
    let last: { id: string; fromGuest: boolean; at: Date } | null = null;
    for (const m of messages) {
      const text = m.text.trim() || (m.attachments > 0 ? `Sent ${m.attachments} file(s). Open them on the platform.` : "");
      if (m.from === "property") {
        const [own] = await run<{ id: string }>(sql`
          update conversation_messages set external_message_id = ${m.messageId}, status = 'sent', error_message = null, updated_at = now()
           where id = (select id from conversation_messages
                        where thread_id = ${thread.id} and organization_id = ${org} and direction = 'outbound' and external_message_id is null
                          and status in ('pending', 'sent', 'failed') and btrim(content_text) = ${text}
                          and created_at < ${m.at.toISOString()}::timestamptz + interval '10 minutes'
                          and not exists (select 1 from conversation_messages x where x.channel = ${t.channel} and x.external_message_id = ${m.messageId})
                        order by created_at limit 1)
          returning id`);
        if (own) continue;
      }
      const inbound = m.from !== "property";
      const [row] = await run<{ id: string }>(sql`
        insert into conversation_messages
          (organization_id, thread_id, channel, external_message_id, external_thread_id, direction, sender_display_name, content_type, content_text,
           status, origin, received_at, sent_at)
        values (${org}, ${thread.id}, ${t.channel}, ${m.messageId}, ${t.threadId}, ${inbound ? "inbound" : "outbound"},
                ${m.from === "guest" ? t.guestName : null}, ${m.from === "platform" ? "system" : m.attachments > 0 && !m.text.trim() ? "image" : "text"}, ${text},
                ${inbound ? "received" : "sent"}, ${m.from === "guest" ? null : "platform"},
                ${inbound ? m.at.toISOString() : null}::timestamptz, ${inbound ? null : m.at.toISOString()}::timestamptz)
        on conflict (channel, external_message_id) do nothing
        returning id`);
      if (row && m.from === "guest") received++;
      if (m.from !== "platform") last = { id: row?.id ?? "", fromGuest: m.from === "guest", at: m.at };
    }
    await run(sql`
      update conversation_threads t
         set total_messages = c.total, last_inbound_at = c.last_in, last_outbound_at = c.last_out,
             last_message_at = greatest(c.last_in, c.last_out, c.last_any),
             unread_count = case when ${received} > 0 or coalesce(c.last_out >= c.last_in, false) then c.unanswered else t.unread_count end,
             status = case when ${received} > 0 and t.status = 'archived' then 'active' else t.status end,
             external_state = ${t.state}, updated_at = now()
        from (select count(*) as total,
                     max(received_at) filter (where direction = 'inbound' and content_type <> 'system') as last_in,
                     max(sent_at) filter (where direction = 'outbound' and status in ('sent', 'delivered', 'read')) as last_out,
                     max(coalesce(received_at, sent_at)) as last_any,
                     count(*) filter (where direction = 'inbound' and content_type <> 'system' and received_at > coalesce(
                       (select max(sent_at) from conversation_messages o
                         where o.thread_id = ${thread.id} and o.direction = 'outbound' and o.status in ('sent', 'delivered', 'read')), '-infinity')) as unanswered
                from conversation_messages where thread_id = ${thread.id} and organization_id = ${org} and status not in ('scheduled', 'cancelled')) c
       where t.id = ${thread.id} and t.organization_id = ${org}`);
    const now = Date.now();
    const isWaiting = last?.id && last.fromGuest && now - last.at.getTime() < FRESH_MS && last.at > link.messagesEnabledAt!;
    return { received, waiting: isWaiting ? last!.id : null };
  });
}

type Tx = Parameters<Parameters<ReturnType<typeof requireDb>["transaction"]>[0]>[0];
const lockThread = (tx: Tx, externalThreadId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${externalThreadId}, 253))`);

/** A conversation can start before its booking arrives here. For a type, the booking also tells which villa it is. */
async function linkBookings(accountId: string): Promise<void> {
  await requireDb().execute(sql`
    update conversation_threads t set booking_id = r.internal_booking_id, villa_id = b.villa_id, sales_type_id = coalesce(b.sales_type_id, t.sales_type_id), updated_at = now()
      from channel_revisions v
      join channel_reservations r on r.id = v.channel_reservation_id
      join bookings b on b.id = r.internal_booking_id
     where t.transport_account_id = ${accountId} and v.account_id = t.transport_account_id and v.external_booking_id = t.external_booking_id
       and b.organization_id = t.organization_id and (b.villa_id = t.villa_id or t.sales_type_id is not null) and t.booking_id is distinct from r.internal_booking_id`);
}

async function readReviews(
  account: ChannelTransportAccount,
  transport: ChannelTransport,
  links: Map<string, ChannelVillaLink>,
  totals: MessageTotals,
): Promise<void> {
  for (let page = 1; page <= REVIEW_PAGES; page++) {
    const { items, more } = await transport.listReviews(page);
    let changed = 0;
    for (const r of items) {
      const link = r.propertyId ? links.get(r.propertyId) : undefined;
      if (link && r.channel) changed += await storeReview(account, link, r);
    }
    totals.reviews += changed;
    // Newest first: a full page without news means the rest is known.
    if (!more || changed === 0) break;
  }
}

async function storeReview(account: ChannelTransportAccount, link: ChannelVillaLink, r: PlatformReview): Promise<number> {
  const rating = r.score === null ? null : r.score / 2;
  const of = (...names: string[]) => {
    const s = r.scores.find((x) => names.includes(x.category))?.score;
    return s === undefined || s < 0 || s > 10 ? null : s / 2;
  };
  const sentiment = rating === null ? null : rating >= 4 ? "positive" : rating < 3 ? "negative" : "neutral";
  const rows = rowsOf(
    await requireDb().execute(sql`
      insert into guest_reviews
        (organization_id, transport_account_id, villa_id, sales_type_id, project_id, booking_id, guest_id, source, external_review_id, external_booking_code,
         reviewer_display_name, rating, cleanliness_rating, communication_rating, location_rating, value_rating, scores, text, response_text,
         review_date, received_at, owner_visible, status, sentiment, platform_hidden, reply_status, replied_at)
      select ${account.organizationId}, ${account.id}, coalesce(b.villa_id, u.villa_id), u.sales_type_id, u.project_id, b.id, b.guest_id, ${r.channel}, ${r.reviewId}, ${r.reservationCode},
             ${r.guestName}, ${rating}::numeric, ${of("clean", "cleanliness")}::numeric, ${of("communication")}::numeric, ${of("location")}::numeric, ${of("value")}::numeric,
             ${JSON.stringify(r.scores)}::text::jsonb, ${r.text}, ${r.reply}, (${r.receivedAt.toISOString()}::timestamptz at time zone 'Asia/Makassar')::date,
             ${r.receivedAt.toISOString()}::timestamptz, ${!r.hidden}, 'published', ${sentiment}, ${r.hidden},
             ${r.reply === null ? "none" : "sent"}, null
        from (select v.id as villa_id, null::uuid as sales_type_id, v.project_id from villas v where v.id = ${link.villaId}
              union all select null, st.id, st.project_id from villa_sales_types st where st.id = ${link.salesTypeId}) u
        left join lateral (
          -- Two types of one complex share a listing: the booking says which one it was.
          select bk.id, bk.guest_id, case when u.sales_type_id is not null then bk.villa_id end as villa_id from channel_reservations cr
            join channel_connections cc on cc.id = cr.channel_connection_id and cc.channel = ${r.channel}
             and (cc.villa_id = u.villa_id or (u.sales_type_id is not null and cc.sales_type_id is not null
                  and cc.transport_account_id = ${account.id} and cc.external_property_id = ${link.externalPropertyId}))
            join bookings bk on bk.id = cr.internal_booking_id and bk.organization_id = ${account.organizationId}
           where cr.organization_id = ${account.organizationId} and cr.external_reservation_id = ${r.reservationCode} limit 1) b on true
      on conflict (transport_account_id, external_review_id) where transport_account_id is not null and external_review_id is not null
      do update set rating = excluded.rating, cleanliness_rating = excluded.cleanliness_rating, communication_rating = excluded.communication_rating,
                    location_rating = excluded.location_rating, value_rating = excluded.value_rating, scores = excluded.scores, text = excluded.text,
                    sentiment = excluded.sentiment, platform_hidden = excluded.platform_hidden,
                    -- A person may have hidden it from the owner; only the platform's own unveiling shows it.
                    owner_visible = case when guest_reviews.platform_hidden and not excluded.platform_hidden then true else guest_reviews.owner_visible end,
                    booking_id = coalesce(guest_reviews.booking_id, excluded.booking_id),
                    response_text = coalesce(excluded.response_text, guest_reviews.response_text),
                    reply_status = case when excluded.response_text is not null then 'sent' else guest_reviews.reply_status end,
                    updated_at = now()
       where (guest_reviews.text, guest_reviews.rating, guest_reviews.platform_hidden, guest_reviews.scores)
             is distinct from (excluded.text, excluded.rating, excluded.platform_hidden, excluded.scores)
          or (excluded.response_text is not null and guest_reviews.response_text is distinct from excluded.response_text)
      returning id`),
  );
  return rows.length;
}

// ---------------------------------------------------------------------------
// Out
// ---------------------------------------------------------------------------

/** Why nothing can be sent to this villa's guests on platforms right now. Null = it can. */
export async function whyNotSendable(organizationId: string, of: { villaId: string | null; salesTypeId: string | null }): Promise<string | null> {
  const unitId = of.salesTypeId ?? of.villaId;
  if (!unitId) return "This conversation belongs to no villa here, so answer on the platform.";
  const [r] = rowsOf<{ mode: string; on: boolean; stopped: boolean; status: string }>(
    await requireDb().execute(sql`
      select l.mode, l.messages_enabled_at is not null as "on", (l.sending_stopped_at is not null or a.sending_stopped_at is not null) as stopped, a.status
        from channel_villa_links l join channel_transport_accounts a on a.id = l.account_id
       where l.unit_id = ${unitId} and l.organization_id = ${organizationId}`),
  );
  if (!r) return "The villa is no longer connected to the platforms. Answer on the platform.";
  if (r.mode !== "live") return "The villa is still in observation: nothing is sent from here. Answer on the platform.";
  if (r.stopped) return "Sending is stopped for this villa. Resume it on the Channels page or answer on the platform.";
  if (!r.on) return "Messages are switched off for this villa. Answer on the platform.";
  if (r.status !== "active") return "The connection to the platforms is down. Answer on the platform.";
  return null;
}

/** Put a stored message on its way. The caller has it in `pending`. */
export async function enqueueMessage(tx: Tx, messageId: string): Promise<void> {
  await tx.execute(sql`
    insert into channel_outbox (organization_id, villa_id, sales_type_id, channel, kind, merge_key, reason, message_id)
    select m.organization_id, case when t.sales_type_id is null then t.villa_id end, t.sales_type_id, m.channel, 'message', 'message:' || t.id, coalesce(m.origin, 'person'), m.id
      from conversation_messages m join conversation_threads t on t.id = m.thread_id
     where m.id = ${messageId}`);
}

export async function enqueueReviewReply(tx: Tx, reviewId: string): Promise<void> {
  await tx.execute(sql`
    insert into channel_outbox (organization_id, villa_id, sales_type_id, channel, kind, merge_key, reason, review_id)
    select organization_id, case when sales_type_id is null then villa_id end, sales_type_id, source, 'review_reply', 'review:' || id, 'person', id from guest_reviews where id = ${reviewId}`);
}

interface Job {
  id: string;
  kind: "message" | "review_reply";
  organization_id: string;
  villa_id: string | null;
  sales_type_id: string | null;
  channel: string;
  attempts: number;
  account_id: string;
  message_id: string | null;
  external_thread_id: string | null;
  external_review_id: string | null;
  text: string | null;
  created_at: string;
}

/** Send what waits. Messages of one conversation go one after another, in order. */
export async function dispatchReplies(opts: { until: number; transportFor?: TransportFor }): Promise<number> {
  const db = requireDb();
  await giveUpStale();
  let sent = 0;
  while (Date.now() < opts.until) {
    const ids = rowsOf<{ id: string }>(
      await db.execute(sql`
        update channel_outbox set lease_until = now() + make_interval(secs => ${LEASE_SECONDS}), attempts = attempts + 1
         where id in (
           select o.id from channel_outbox o
             join channel_villa_links l on l.unit_id = o.unit_id and l.mode = 'live' and l.sending_stopped_at is null
             join channel_transport_accounts a on a.id = l.account_id and a.sending_stopped_at is null and a.status = 'active'
            where o.kind in ('message', 'review_reply') and o.status = 'pending' and o.next_attempt_at <= now()
              and (o.lease_until is null or o.lease_until < now())
              and not exists (select 1 from channel_outbox e where e.merge_key = o.merge_key and e.status = 'pending' and e.version < o.version)
            order by o.version limit 5
            for update of o skip locked)
        returning id`),
    ).map((r) => r.id);
    if (ids.length === 0) break;
    const jobs = await jobsOf(ids);
    for (const j of jobs) {
      const [account] = await db.select().from(channelTransportAccounts).where(eq(channelTransportAccounts.id, j.account_id));
      try {
        await sendOne((opts.transportFor ?? openTransport)(account), j);
        sent++;
      } catch (err) {
        await postponeReply(j, err);
      }
    }
  }
  return sent;
}

async function jobsOf(ids: string[]): Promise<Job[]> {
  return rowsOf<Job>(
    await requireDb().execute(sql`
        select o.id, o.kind, o.organization_id, o.villa_id, o.sales_type_id, o.channel, o.attempts, l.account_id, o.message_id, t.external_thread_id, r.external_review_id,
               coalesce(m.content_text, r.reply_draft) as text, coalesce(m.created_at, o.created_at) as created_at
          from channel_outbox o
          left join channel_villa_links l on l.unit_id = o.unit_id
          left join conversation_messages m on m.id = o.message_id
          left join conversation_threads t on t.id = m.thread_id
          left join guest_reviews r on r.id = o.review_id
         where o.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`),
  );
}

async function giveUpStale(): Promise<void> {
  const stale = rowsOf<{ id: string }>(
    await requireDb().execute(sql`
      select id from channel_outbox
       where kind in ('message', 'review_reply') and status = 'pending' and created_at < now() - make_interval(hours => ${STALE_HOURS})
         and (lease_until is null or lease_until < now()) limit 50`),
  ).map((r) => r.id);
  if (stale.length === 0) return;
  for (const j of await jobsOf(stale)) await postponeReply(j, new TransportError("stale", "It waited too long, so it was held back.", "rejected"));
}

async function sendOne(transport: ChannelTransport, j: Job): Promise<void> {
  const db = requireDb();
  let taskId: string | null = null;
  if (j.kind === "message") {
    if (!j.external_thread_id || !j.text) throw new TransportError("gone", "The conversation is no longer there.", "rejected");
    // The previous try may have arrived although its answer did not.
    if (j.attempts > 1) taskId = await findArrived(transport, j);
    taskId ??= await transport.sendMessage(j.external_thread_id, j.text);
    await db.transaction(async (tx) => {
      await lockThread(tx, j.external_thread_id!);
      // Reading the thread can be faster than this answer: then the message is here twice.
      if (taskId) {
        await tx.execute(sql`delete from conversation_messages where channel = ${j.channel} and external_message_id = ${taskId} and id <> ${j.message_id} and origin = 'platform' and organization_id = ${j.organization_id}`);
      }
      await tx.execute(sql`
        update conversation_messages set status = 'sent', external_message_id = coalesce(${taskId}, external_message_id), sent_at = now(), error_message = null, updated_at = now()
         where id = ${j.message_id} and organization_id = ${j.organization_id}`);
      await tx.execute(sql`
        update conversation_threads t set last_outbound_at = now(), last_message_at = now(), unread_count = 0, total_messages = total_messages + 1, updated_at = now()
          from conversation_messages m where m.id = ${j.message_id} and t.id = m.thread_id and t.organization_id = ${j.organization_id}`);
      await tx.execute(sql`update channel_outbox set status = 'sent', finished_at = now(), lease_until = null, external_task_id = ${taskId}, last_error = null where id = ${j.id}`);
    });
    await resolveAlert(j.organization_id, "message_failed", j.message_id!);
    return;
  }
  if (!j.external_review_id || !j.text) throw new TransportError("gone", "The review is no longer there.", "rejected");
  // Answering a review twice sets the same text again.
  await transport.replyToReview(j.external_review_id, j.text);
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      update guest_reviews set reply_status = 'sent', response_text = reply_draft, replied_at = now(), reply_error = null, updated_at = now()
       where id = (select review_id from channel_outbox where id = ${j.id}) and organization_id = ${j.organization_id}`);
    await tx.execute(sql`update channel_outbox set status = 'sent', finished_at = now(), lease_until = null, last_error = null where id = ${j.id}`);
  });
}

/** Did this text reach the conversation after it was written? Ids we already know belong to other messages. */
async function findArrived(transport: ChannelTransport, j: Job): Promise<string | null> {
  const since = new Date(j.created_at).getTime() - 60_000;
  const same = (await transport.listMessages(j.external_thread_id!)).filter((m) => m.from === "property" && m.at.getTime() >= since && m.text.trim() === j.text!.trim());
  for (const m of same) {
    const known = rowsOf(
      await requireDb().execute(sql`
        select 1 from conversation_messages
         where channel = ${j.channel} and external_message_id = ${m.messageId} and origin is distinct from 'platform' and id <> ${j.message_id}`),
    );
    if (known.length === 0) return m.messageId;
  }
  return null;
}

async function postponeReply(j: Job, err: unknown): Promise<void> {
  const db = requireDb();
  const known = err instanceof TransportError;
  const message = known ? err.message : "Something went wrong on our side.";
  if (!known) logger.error("reply not sent", { area: "channel.messages", outboxId: j.id, error: safeErrorText(err) });
  const waiting = known && err.retryAfterMs !== undefined;
  const giveUp = (known && err.kind !== "failed") || (!waiting && j.attempts >= MAX_ATTEMPTS);
  const next = giveUp ? NEVER : new Date(Date.now() + ((known && err.retryAfterMs) || retryDelayMs(j.attempts)));
  await db.execute(sql`
    update channel_outbox
       set status = ${giveUp ? "needs_person" : "pending"}, next_attempt_at = ${next.toISOString()}::timestamptz, lease_until = null,
           finished_at = ${giveUp ? sql`now()` : sql`null`}, last_error = ${message}, last_error_code = ${known ? err.code : "internal"}
     where id = ${j.id}`);
  if (!giveUp) return;
  if (j.kind === "review_reply") {
    await db.execute(sql`
      update guest_reviews set reply_status = 'failed', reply_error = ${message}, updated_at = now()
       where id = (select review_id from channel_outbox where id = ${j.id}) and organization_id = ${j.organization_id}`);
    return;
  }
  await db.execute(sql`
    update conversation_messages set status = 'failed', error_message = ${message}, updated_at = now()
     where id = ${j.message_id} and organization_id = ${j.organization_id}`);
  await raiseAlert({
    organizationId: j.organization_id,
    villaId: j.villa_id,
    salesTypeId: j.sales_type_id,
    channel: j.channel,
    kind: "message_failed",
    key: j.message_id!,
    title: "A message to a guest was not delivered",
    detail: `${message} Open the inbox to send it again, or answer on the platform.`,
  });
}
