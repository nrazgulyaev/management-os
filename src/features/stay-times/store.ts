import "server-only";

import { sql } from "drizzle-orm";
import { getDb, requireDb, rowsOf } from "@/lib/db/client";
import { bookingThreadSql } from "@/features/guest-journey/services";
import { DEFAULT_CHECK_IN, DEFAULT_CHECK_OUT } from "@/features/guest-journey/rules-pure";
import { arrivalInstant, ASK_AGAIN_HOURS, ASKED_EVENT, fitsStay, TOLD_EVENT, type Side, type SideState, type StayTimes } from "./stay-times-pure";

const uuids = (ids: string[]) => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
/** Booking `b` has a guest page that still opens. */
const hasGuestPageSql = sql`exists (select 1 from guest_stay_tokens k where k.booking_id = b.id and k.status = 'active' and k.expires_at > now())`;
/** A question that was taken back before it left was never asked. */
const leftSql = (e: string) => sql`not exists (select 1 from conversation_messages q where q.id = ${sql.raw(e)}.source_message_id and q.status in ('cancelled', 'failed'))`;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** Booking id to what is known about its hours. The company is the caller's to prove. */
export async function loadStayTimes(organizationId: string, bookingIds: string[]): Promise<Record<string, StayTimes>> {
  const db = getDb();
  if (!db || bookingIds.length === 0) return {};
  const [rows, events] = await Promise.all([
    db.execute(sql`
      select b.id, b.check_in::text as check_in, b.check_out::text as check_out, (th.id is not null or ${hasGuestPageSql}) as can_write,
             to_char(coalesce(l.check_in_from, tp.default_checkin_time), 'HH24:MI') as check_in_from,
             to_char(coalesce(l.check_out_until, tp.default_checkout_time), 'HH24:MI') as check_out_until,
             (select nullif(trim(r.arrival_time), '') from direct_booking_requests r where r.booking_id = b.id order by r.created_at desc limit 1) as form
        from bookings b
        left join guests g on g.id = b.guest_id
        left join villa_listing_profiles l on l.villa_id = b.villa_id and l.organization_id = b.organization_id
        left join org_turnover_policy tp on tp.organization_id = b.organization_id
        ${bookingThreadSql}
       where b.organization_id = ${organizationId} and b.id in (${uuids(bookingIds)})`),
    // What was said last counts, not the latest hour.
    db.execute(sql`
      select distinct on (booking_id, event_type) booking_id, event_type, event_at, notes
        from booking_stay_events e
       where ${leftSql("e")} and organization_id = ${organizationId} and booking_id in (${uuids(bookingIds)})
         and event_type in (${TOLD_EVENT.arrival}, ${TOLD_EVENT.departure}, ${ASKED_EVENT.arrival}, ${ASKED_EVENT.departure})
       order by booking_id, event_type, created_at desc`),
  ]);
  const last = new Map(rowsOf<{ booking_id: string; event_type: string; event_at: string; notes: string | null }>(events).map((e) => [`${e.booking_id}:${e.event_type}`, e]));
  const side = (id: string, which: Side, date: string, form: string | null): SideState => {
    const told = last.get(`${id}:${TOLD_EVENT[which]}`);
    const at = iso(told?.event_at);
    const valid = at !== null && fitsStay(at, date);
    return { at: valid ? at : null, words: valid ? (told?.notes ?? null) : null, form, askedAt: iso(last.get(`${id}:${ASKED_EVENT[which]}`)?.event_at) };
  };
  return Object.fromEntries(
    rowsOf<Record<string, string | null> & { id: string; check_in: string; check_out: string; can_write: unknown }>(rows).map((r) => [
      r.id,
      {
        arrival: side(r.id, "arrival", r.check_in, r.form),
        departure: side(r.id, "departure", r.check_out, null),
        canWrite: r.can_write === true,
        checkInFrom: r.check_in_from ?? DEFAULT_CHECK_IN,
        checkOutUntil: r.check_out_until ?? DEFAULT_CHECK_OUT,
      },
    ]),
  );
}

/** A time read from a guest's message. The same message never counts twice. */
export async function recordToldTime(organizationId: string, bookingId: string, side: Side, at: Date, quote: string | null, messageId: string | null): Promise<boolean> {
  const rows = rowsOf(
    await requireDb().execute(sql`
      insert into booking_stay_events (organization_id, booking_id, event_type, event_at, notes, source_message_id)
      values (${organizationId}, ${bookingId}, ${TOLD_EVENT[side]}, ${at.toISOString()}::timestamptz, ${quote}, ${messageId})
      on conflict (source_message_id, event_type) where source_message_id is not null do nothing
      returning id`),
  );
  return rows.length > 0;
}

/** Take the right to ask. Null = somebody has just asked. */
export async function claimAsk(organizationId: string, bookingId: string, side: Side, userId: string | null): Promise<string | null> {
  return requireDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stay-time-ask:${bookingId}:${side}`}))`);
    const [row] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        insert into booking_stay_events (organization_id, booking_id, event_type, event_at, created_by)
        select ${organizationId}, ${bookingId}, ${ASKED_EVENT[side]}, now(), ${userId}
         where not exists (select 1 from booking_stay_events e
                            where ${leftSql("e")} and booking_id = ${bookingId} and event_type = ${ASKED_EVENT[side]} and created_at > now() - make_interval(hours => ${ASK_AGAIN_HOURS}))
        returning id`),
    );
    return row?.id ?? null;
  });
}

/** The question is on its way (`messageId` when it went into a conversation), or did not leave after all. */
export async function settleAsk(askId: string, sent: boolean, messageId: string | null): Promise<void> {
  if (!sent) await requireDb().execute(sql`delete from booking_stay_events where id = ${askId}`);
  else if (messageId) await requireDb().execute(sql`update booking_stay_events set source_message_id = ${messageId} where id = ${askId}`);
}

/** Was this guest asked in the last days? */
export async function wasAsked(bookingId: string): Promise<boolean> {
  return (
    rowsOf(
      await requireDb().execute(sql`
        select 1 from booking_stay_events e
         where ${leftSql("e")} and booking_id = ${bookingId} and event_type in (${ASKED_EVENT.arrival}, ${ASKED_EVENT.departure})
           and created_at > now() - interval '3 days' limit 1`),
    ).length > 0
  );
}

/** Does the company read times out of every guest message? */
export const readsStayTimes = async (organizationId: string): Promise<boolean> =>
  rowsOf(await requireDb().execute(sql`select 1 from org_messaging_settings where organization_id = ${organizationId} and read_stay_times`)).length > 0;

/** The guest picked "HH:MM" (Bali) in the online check-in. The company is the caller's to prove. */
export async function recordChosenArrival(organizationId: string, bookingId: string, checkIn: string, time: string): Promise<void> {
  const at = arrivalInstant(checkIn, time);
  if (!at) return;
  const known = (await loadStayTimes(organizationId, [bookingId]))[bookingId]?.arrival.at;
  // Saving the form again is not news.
  if (known && Date.parse(known) === at.getTime()) return;
  await recordToldTime(organizationId, bookingId, "arrival", at, null, null);
}
