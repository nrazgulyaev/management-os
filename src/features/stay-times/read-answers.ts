import "server-only";

import { sql } from "drizzle-orm";
import { getDb, requireDb, rowsOf } from "@/lib/db/client";
import { isUniqueViolation } from "@/lib/db/errors";
import { serviceRequests } from "@/lib/db/schema/operations";
import { recordAuditEvent } from "@/features/audit/services";
import { callGuestConcierge } from "@/features/guest-ai-concierge/provider";
import { loadBookingFacts } from "@/features/guest-journey/services";
import { holdsAccess } from "@/features/guest-replies/draft-pure";
import { aiReady, mayHoldSecret, type Ask } from "@/features/inbox/translate";
import { queueNotification } from "@/features/notifications/services";
import { buildServiceRequestCode } from "@/features/operations/codes";
import { nextDailyCounter } from "@/features/operations/services";
import { queueMessage } from "@/lib/messaging/outgoing";
import { logger } from "@/lib/observability/logger";
import { baliDate } from "@/lib/stay-dates";
import { inGuestLanguage } from "./ask";
import { loadStayTimes, recordToldTime, wasAsked } from "./store";
import {
  ASKED_EVENT,
  baliClock,
  mayNameTime,
  parseReading,
  READ_SYSTEM,
  readPrompt,
  REQUEST_LABEL,
  SIDES,
  thanksText,
  type RequestType,
  type Side,
  type StayDates,
} from "./stay-times-pure";

/**
 * Reads arrival and departure times out of guests' messages and puts them on the booking.
 * After a question of ours it also reads what the guest orders, such as a car, and hands it
 * to the concierge as a request: nothing is booked or priced without a person.
 *
 * A message is read when its conversation was asked, or when the company switched reading
 * on for every message.
 */

/** Older messages are history, not news. */
const FRESH_HOURS = 48;
/** When the AI does not answer, a message is tried again for this long. */
const RETRY_MINUTES = 30;
const BATCH = 20;
const MAX_TEXT = 1500;

interface Stay extends StayDates {
  id: string;
  status: string;
  villaId: string;
  guestId: string | null;
  language: string | null;
}
type Talk = Array<{ from: "guest" | "us"; text: string }>;

interface Outcome {
  told: Partial<Record<Side, Date>>;
  requests: RequestType[];
}

const isOpen = (b: { status: string; checkOut: string }, today: string) => ["confirmed", "checked_in", "tentative"].includes(b.status) && b.checkOut >= today;

async function stayById(organizationId: string, bookingId: string): Promise<Stay | null> {
  const [b] = rowsOf<Stay>(
    await requireDb().execute(sql`
      select b.id, b.status, b.check_in::text as "checkIn", b.check_out::text as "checkOut", b.villa_id as "villaId", b.guest_id as "guestId", g.preferred_language as language
        from bookings b left join guests g on g.id = b.guest_id
       where b.id = ${bookingId} and b.organization_id = ${organizationId}`),
  );
  return b && isOpen(b, baliDate()) ? b : null;
}

/** Null = the AI gave no usable answer. */
async function understand(organizationId: string, stay: Stay, talk: Talk, message: string, source: { messageId: string | null; asked: boolean }, ask: Ask): Promise<Outcome | null> {
  const out: Outcome = { told: {}, requests: [] };
  // An answer to our question can be "yes please"; any other message has to name an hour.
  if ((!source.asked && !mayNameTime(message)) || mayHoldSecret(message, "guest", [])) return out;
  const text = message.slice(0, MAX_TEXT);
  const shown = talk.map((x) => ({ from: x.from, text: holdsAccess(x.text) ? "(a message about access, not shown)" : x.text.slice(0, MAX_TEXT) }));
  const answer = await ask(READ_SYSTEM, readPrompt(stay, [...shown, { from: "guest", text }]));
  const reading = answer.ok && answer.text ? parseReading(answer.text, text, stay) : null;
  if (!reading) return null;
  for (const side of SIDES) {
    const r = reading[side];
    if (!r || (side === "arrival" && stay.status === "checked_in")) continue;
    if (!(await recordToldTime(organizationId, stay.id, side, r.at, r.quote, source.messageId))) continue;
    out.told[side] = r.at;
    await recordAuditEvent({
      organizationId,
      actorUserId: null,
      action: "booking.stay_time.read",
      entityType: "booking",
      entityId: stay.id,
      after: { side, at: r.at.toISOString(), messageId: source.messageId },
    });
  }
  if (source.asked) {
    for (const r of reading.requests) {
      if (await openRequest(organizationId, stay, r.type, r.quote, out.told.departure ?? null)) out.requests.push(r.type);
    }
  }
  return out;
}

/** One open request of a kind per booking. False = it is there already. */
async function openRequest(organizationId: string, stay: Stay, type: RequestType, quote: string, leavesAt: Date | null): Promise<boolean> {
  const db = requireDb();
  const title = type === "transfer" && leavesAt ? `Car at departure, guest leaves at ${baliClock(leavesAt.toISOString())}` : `${REQUEST_LABEL[type]} asked for in the chat`;
  for (let attempt = 0; ; attempt++) {
    const requestCode = buildServiceRequestCode((await nextDailyCounter("SR")) + attempt);
    try {
      const id = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stay-request:${stay.id}:${type}`}))`);
        const there = rowsOf(
          await tx.execute(sql`select 1 from service_requests where booking_id = ${stay.id} and request_type = ${type} and status not in ('completed', 'cancelled') limit 1`),
        );
        if (there.length) return null;
        const [row] = await tx
          .insert(serviceRequests)
          .values({
            requestCode,
            villaId: stay.villaId,
            bookingId: stay.id,
            guestId: stay.guestId,
            requestType: type,
            title,
            message: `The guest wrote: “${quote}”`,
            preferredTime: type === "transfer" ? leavesAt : null,
          })
          .returning({ id: serviceRequests.id });
        return row.id;
      });
      if (!id) return false;
      await recordAuditEvent({ organizationId, actorUserId: null, action: "booking.stay_request.create", entityType: "service_request", entityId: id, after: { bookingId: stay.id, requestCode, type } });
      for (const role of ["concierge", "property_manager"]) {
        try {
          await queueNotification({
            recipientType: "role",
            organizationId,
            channel: "in_app",
            templateKey: "guest_stay.service_request_created",
            title,
            body: `The guest wrote: “${quote}”`,
            payload: { recipientRole: role, requestCode, bookingId: stay.id },
            priority: "normal",
            dedupeKey: `guest_sr:${id}:${role}`,
          });
        } catch (err) {
          logger.error("concierge not told about a request", { area: "stay-times.request", requestId: id, error: err instanceof Error ? err.name : "unknown" });
        }
      }
      return true;
    } catch (err) {
      if (!isUniqueViolation(err) || attempt >= 4) throw err;
    }
  }
}

async function thanks(organizationId: string, stay: Stay, threadId: string | null, done: Outcome, ask?: Ask) {
  const times = (await loadStayTimes(organizationId, [stay.id]))[stay.id];
  return inGuestLanguage(organizationId, threadId, stay.language, thanksText(done.told, done.requests, times, stay), ask);
}

const something = (o: Outcome) => Object.keys(o.told).length > 0 || o.requests.length > 0;

// --------------------------------------------------------------------------------------------
// The concierge chat of the guest page
// --------------------------------------------------------------------------------------------

/** The reply when the message answers our question, null when the concierge should answer as usual. */
export async function answerInConciergeChat(
  organizationId: string,
  bookingId: string,
  history: ReadonlyArray<{ role: "user" | "assistant"; content: string }>,
  message: string,
  ask?: Ask,
): Promise<string | null> {
  if ((!ask && !aiReady()) || !(await wasAsked(bookingId))) return null;
  const stay = await stayById(organizationId, bookingId);
  if (!stay) return null;
  const talk: Talk = history.map((m) => ({ from: m.role === "user" ? "guest" : "us", text: m.content }));
  const done = await understand(organizationId, stay, talk, message, { messageId: null, asked: true }, ask ?? callGuestConcierge);
  // A question next to the answer is left to the concierge; the time is stored either way.
  return done && something(done) && !message.includes("?") ? (await thanks(organizationId, stay, null, done, ask)).text : null;
}

// --------------------------------------------------------------------------------------------
// Conversations: platforms, WhatsApp, Telegram
// --------------------------------------------------------------------------------------------

interface Waiting {
  id: string;
  organization_id: string;
  thread_id: string;
  booking_id: string | null;
  text: string;
  received_at: string;
  /** Our question came before it, and an automation put it. */
  asked: boolean;
  asked_by_us: boolean;
}

async function readOne(m: Waiting, ask?: Ask): Promise<"told" | "nothing" | "no_answer"> {
  const db = requireDb();
  const today = baliDate();
  const org = m.organization_id;
  // The linked booking, otherwise the guest's nearest one that is not over.
  const bookingId =
    m.booking_id ??
    (await loadBookingFacts(org)).filter((b) => b.threadId === m.thread_id && isOpen(b, today)).sort((a, b) => a.checkIn.localeCompare(b.checkIn))[0]?.id;
  const stay = bookingId ? await stayById(org, bookingId) : null;
  if (!stay) return "nothing";
  const at = new Date(m.received_at).toISOString();
  const talk: Talk = rowsOf<{ direction: string; text: string }>(
    await db.execute(sql`
      select direction, content_text as text from conversation_messages
       where thread_id = ${m.thread_id} and organization_id = ${org} and content_text is not null and id <> ${m.id}
         and content_type <> 'system' and channel <> 'internal_note' and status not in ('cancelled', 'failed', 'scheduled')
         and coalesce(received_at, sent_at, created_at) <= ${at}::timestamptz
       order by coalesce(received_at, sent_at, created_at) desc limit 5`),
  )
    .reverse()
    .map((x) => ({ from: x.direction === "inbound" ? "guest" : "us", text: x.text }));
  const done = await understand(org, stay, talk, m.text, { messageId: m.id, asked: m.asked }, ask ?? callGuestConcierge);
  if (!done) return "no_answer";
  if (!something(done)) return "nothing";
  // Only where an automation asked, and nobody has written since.
  if (m.asked_by_us && !m.text.includes("?")) {
    const later = rowsOf(
      await db.execute(sql`
        select 1 from conversation_messages where thread_id = ${m.thread_id} and organization_id = ${org} and id <> ${m.id}
           and content_type <> 'system' and channel <> 'internal_note' and status not in ('cancelled', 'scheduled')
           and coalesce(received_at, sent_at, created_at) > ${at}::timestamptz limit 1`),
    );
    if (later.length === 0) {
      const said = await thanks(org, stay, m.thread_id, done, ask);
      await queueMessage({ organizationId: org, threadId: m.thread_id, text: said.text, origin: "automation", language: said.language });
    }
  }
  return "told";
}

export async function readStayTimeAnswers(ask?: Ask): Promise<{ read: number; told: number }> {
  const out = { read: 0, told: 0 };
  const db = getDb();
  if (!db || (!ask && !aiReady())) return out;
  const asked = sql`
    select x.origin from booking_stay_events e join conversation_messages x on x.id = e.source_message_id
     where x.thread_id = m.thread_id and e.organization_id = m.organization_id and e.event_type in (${ASKED_EVENT.arrival}, ${ASKED_EVENT.departure})
       and x.status not in ('cancelled', 'failed', 'scheduled') and e.created_at <= m.received_at and e.created_at > m.received_at - interval '3 days'
     order by e.created_at desc limit 1`;
  // Taken before it is read, so two workers cannot both spend on the same message.
  const waiting = rowsOf<Waiting>(
    await db.execute(sql`
      with due as (
        select m.id, a.thread is not null as asked, a.origin is not distinct from 'automation' as asked_by_us
          from conversation_messages m
          left join lateral (select m.thread_id as thread, q.origin from (${asked}) q) a on true
         where m.direction = 'inbound' and m.content_type = 'text' and m.stay_time_read_at is null
           and m.received_at > now() - make_interval(hours => ${FRESH_HOURS})
           and (a.thread is not null or exists (select 1 from org_messaging_settings s where s.organization_id = m.organization_id and s.read_stay_times))
         order by m.received_at limit ${BATCH} for update of m skip locked)
      update conversation_messages m set stay_time_read_at = now()
        from due, conversation_threads t
       where m.id = due.id and t.id = m.thread_id
      returning m.id, m.organization_id, m.thread_id, t.booking_id, coalesce(m.content_text, '') as text, m.received_at, due.asked, due.asked_by_us`),
  ).sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at));
  for (const m of waiting) {
    let result: Awaited<ReturnType<typeof readOne>> = "no_answer";
    try {
      result = await readOne(m, ask);
    } catch (err) {
      logger.error("stay time not read", { area: "stay-times.read", messageId: m.id, error: err instanceof Error ? err.name : "unknown" });
    }
    out.read++;
    if (result === "told") out.told++;
    if (result === "no_answer") {
      await db.execute(sql`update conversation_messages set stay_time_read_at = null where id = ${m.id} and received_at > now() - make_interval(mins => ${RETRY_MINUTES})`);
    }
  }
  return out;
}
