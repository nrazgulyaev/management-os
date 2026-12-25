import "server-only";

import { sql } from "drizzle-orm";
import { getDb, requireDb, rowsOf } from "@/lib/db/client";
import { recordAuditEvent } from "@/features/audit/services";
import { callGuestConcierge } from "@/features/guest-ai-concierge/provider";
import { loadBookingFacts } from "@/features/guest-journey/services";
import { holdsAccess } from "@/features/guest-replies/draft-pure";
import { aiReady, mayHoldSecret, type Ask } from "@/features/inbox/translate";
import { baliDate } from "@/lib/stay-dates";
import { logger } from "@/lib/observability/logger";
import { recordToldTime } from "./store";
import { ASKED_EVENT, mayNameTime, parseReading, READ_SYSTEM, readPrompt, SIDES } from "./stay-times-pure";

/**
 * Reads arrival and departure times out of guests' messages and puts them on the booking.
 * It never writes to a guest. A message is read when its conversation was asked by us, or
 * when the company switched reading on for every message.
 */

/** Older messages are history, not news. */
const FRESH_HOURS = 48;
/** When the AI does not answer, a message is tried again for this long. */
const RETRY_MINUTES = 30;
const BATCH = 20;

interface Waiting {
  id: string;
  organization_id: string;
  thread_id: string;
  booking_id: string | null;
  text: string;
  received_at: string;
}

interface Stay {
  id: string;
  status: string;
  checkIn: string;
  checkOut: string;
}

/** The stay a conversation is about: the linked booking, otherwise the guest's nearest one that is not over. */
async function stayOf(m: Waiting, today: string): Promise<Stay | null> {
  const open = (b: Stay) => ["confirmed", "checked_in", "tentative"].includes(b.status) && b.checkOut >= today;
  if (m.booking_id) {
    const [b] = rowsOf<{ id: string; status: string; check_in: string; check_out: string }>(
      await requireDb().execute(sql`select id, status, check_in::text as check_in, check_out::text as check_out from bookings where id = ${m.booking_id} and organization_id = ${m.organization_id}`),
    );
    const stay = b && { id: b.id, status: b.status, checkIn: b.check_in, checkOut: b.check_out };
    return stay && open(stay) ? stay : null;
  }
  return (await loadBookingFacts(m.organization_id)).filter((b) => b.threadId === m.thread_id && open(b)).sort((a, b) => a.checkIn.localeCompare(b.checkIn))[0] ?? null;
}

async function readOne(m: Waiting, ask: Ask): Promise<"told" | "nothing" | "no_answer"> {
  if (!mayNameTime(m.text) || mayHoldSecret(m.text, "guest", [])) return "nothing";
  const stay = await stayOf(m, baliDate());
  if (!stay) return "nothing";
  const talk = rowsOf<{ direction: string; text: string }>(
    await requireDb().execute(sql`
      select direction, left(content_text, 1500) as text from conversation_messages
       where thread_id = ${m.thread_id} and organization_id = ${m.organization_id} and content_text is not null and id <> ${m.id}
         and content_type <> 'system' and channel <> 'internal_note' and status not in ('cancelled', 'failed', 'scheduled')
         and coalesce(received_at, sent_at, created_at) <= ${new Date(m.received_at).toISOString()}::timestamptz
       order by coalesce(received_at, sent_at, created_at) desc limit 5`),
  )
    .reverse()
    .map((x) => ({ from: x.direction === "inbound" ? ("guest" as const) : ("us" as const), text: holdsAccess(x.text) ? "(a message about access, not shown)" : x.text }));
  const text = m.text.slice(0, 1500);
  const answer = await ask(READ_SYSTEM, readPrompt(stay, [...talk, { from: "guest", text }]));
  const reading = answer.ok && answer.text ? parseReading(answer.text, text, stay) : null;
  if (!reading) return "no_answer";
  let told = false;
  for (const side of SIDES) {
    const r = reading[side];
    if (!r || (side === "arrival" && stay.status === "checked_in")) continue;
    if (!(await recordToldTime(m.organization_id, stay.id, side, r.at, r.quote, m.id))) continue;
    told = true;
    await recordAuditEvent({
      organizationId: m.organization_id,
      actorUserId: null,
      action: "booking.stay_time.read",
      entityType: "booking",
      entityId: stay.id,
      after: { side, at: r.at.toISOString(), messageId: m.id },
    });
  }
  return told ? "told" : "nothing";
}

export async function readStayTimeAnswers(ask?: Ask): Promise<{ read: number; told: number }> {
  const out = { read: 0, told: 0 };
  const db = getDb();
  if (!db || (!ask && !aiReady())) return out;
  // Taken before it is read, so two workers cannot both spend on the same message.
  const waiting = rowsOf<Waiting>(
    await db.execute(sql`
      update conversation_messages m set stay_time_read_at = now()
        from conversation_threads t
       where t.id = m.thread_id and m.id in (
         select x.id from conversation_messages x
          where x.direction = 'inbound' and x.content_type = 'text' and x.stay_time_read_at is null
            and x.received_at > now() - make_interval(hours => ${FRESH_HOURS})
            and (exists (select 1 from org_messaging_settings s where s.organization_id = x.organization_id and s.read_stay_times)
              or exists (select 1 from booking_stay_events e join conversation_messages q on q.id = e.source_message_id
                          where q.thread_id = x.thread_id and e.organization_id = x.organization_id
                            and e.event_type in (${ASKED_EVENT.arrival}, ${ASKED_EVENT.departure}) and e.created_at <= x.received_at))
          order by x.received_at limit ${BATCH} for update skip locked)
      returning m.id, m.organization_id, m.thread_id, t.booking_id, coalesce(m.content_text, '') as text, m.received_at`),
  ).sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at));
  for (const m of waiting) {
    let result: Awaited<ReturnType<typeof readOne>> = "no_answer";
    try {
      result = await readOne(m, ask ?? callGuestConcierge);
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
