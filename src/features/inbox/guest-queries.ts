import "server-only";

import { mapPool } from "@/lib/db/map-pool";
import { eq, sql } from "drizzle-orm";
import { getDb, requireDb, rowsOf } from "@/lib/db/client";
import { isPlatformChannel, orgMessagingSettings } from "@/lib/db/schema/messaging";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { baliDate } from "@/features/availability/villa-availability";
import { topicFacts, wifiOf, type ThreadBooking } from "@/features/guest-replies/facts";
import { TOPICS, type Topic } from "@/features/guest-replies/topics-pure";
import { formatMoneyMinor } from "@/lib/money";
import { aiReady } from "./translate";
import { paymentState, type PaymentState, type ReplyValues, firstName } from "./guest-pure";
import type { InboxItem } from "./inbox-pure";

/** Reads of the guest inbox. The company is always a parameter that came from requireOrgId(). */

export interface SideBooking {
  id: string;
  code: string;
  status: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number | null;
  children: number | null;
  /** Null = this role does not see money. */
  payment: { state: PaymentState; total: string; paid: string; due: string } | null;
}
export interface SideTask { id: string; title: string; category: string; status: string; priority: string }
export interface ConversationExtras {
  /** A messaging conversation: drafts, saved replies, translation, send later and tasks. */
  thread: boolean;
  platform: boolean;
  aiReady: boolean;
  teamLanguage: string;
  booking: SideBooking | null;
  villaId: string | null;
  villaName: string | null;
  tasks: SideTask[];
  canLink: boolean;
  canTask: boolean;
}

export async function teamLanguage(organizationId: string): Promise<string> {
  const [r] = await requireDb().select({ l: orgMessagingSettings.teamLanguage }).from(orgMessagingSettings).where(eq(orgMessagingSettings.organizationId, organizationId));
  return r?.l ?? "en";
}

const minor = (v: unknown) => Math.round(Number(v ?? 0) * 100);

async function sideBooking(org: string, bookingId: string, money: boolean): Promise<SideBooking | null> {
  const [r] = rowsOf<Record<string, unknown>>(
    await requireDb().execute(sql`
      select b.id::text as id, b.booking_code, b.status, b.check_in::text as check_in, b.check_out::text as check_out, b.nights, b.adults, b.children,
             b.gross_amount, b.currency, c.type as channel_type,
             (select coalesce(sum(p.amount), 0) from booking_payments p
               where p.booking_id = b.id and p.organization_id = ${org} and p.status = 'captured' and p.currency = b.currency) as paid
        from bookings b left join booking_channels c on c.id = b.channel_id
       where b.id = ${bookingId} and b.organization_id = ${org}`),
  );
  if (!r) return null;
  const n = (k: string) => (r[k] === null || r[k] === undefined ? null : Number(r[k]));
  const currency = String(r.currency);
  const gross = minor(r.gross_amount);
  const paid = minor(r.paid);
  return {
    id: String(r.id),
    code: String(r.booking_code),
    status: String(r.status),
    checkIn: String(r.check_in),
    checkOut: String(r.check_out),
    nights: n("nights") ?? 0,
    adults: n("adults"),
    children: n("children"),
    payment: money
      ? { state: paymentState(gross, paid, r.channel_type === "ota"), total: formatMoneyMinor(gross, currency), paid: formatMoneyMinor(paid, currency), due: formatMoneyMinor(Math.max(0, gross - paid), currency) }
      : null,
  };
}

async function openTasks(org: string, bookingId: string | null, villaId: string | null): Promise<SideTask[]> {
  if (!bookingId && !villaId) return [];
  return rowsOf<SideTask>(
    await requireDb().execute(sql`
      select t.id::text as id, t.title, t.category, t.status, t.priority from operation_tasks t
       where t.organization_id = ${org} and t.status in ('open', 'scheduled', 'in_progress', 'blocked')
         and (t.booking_id = ${bookingId}::uuid or t.villa_id = ${villaId}::uuid)
       order by (t.booking_id = ${bookingId}::uuid) desc nulls last, t.scheduled_for nulls last, t.created_at desc limit 8`),
  );
}

export async function conversationExtras(org: string, item: InboxItem): Promise<ConversationExtras> {
  const ctx = await getCurrentUserContext();
  const money = hasPermission(ctx, "finance.read") || hasPermission(ctx, "bookings.write");
  const thread = item.kind === "thread";
  const [booking, tasks, link] = await Promise.all([
    item.bookingId ? sideBooking(org, item.bookingId, money) : null,
    item.kind === "owner" ? [] : openTasks(org, item.bookingId, item.villaId),
    thread
      ? requireDb().execute(sql`select booking_id from conversation_threads where id = ${item.id} and organization_id = ${org}`)
      : null,
  ]);
  const linked = link ? rowsOf<{ booking_id: string | null }>(link)[0]?.booking_id : null;
  return {
    thread,
    platform: isPlatformChannel(item.channel),
    aiReady: aiReady(),
    teamLanguage: await teamLanguage(org),
    booking,
    villaId: item.villaId,
    villaName: item.villaName,
    tasks,
    canLink: thread && !linked,
    canTask: thread && hasPermission(ctx, "operations.write"),
  };
}

export interface LinkCandidate { id: string; code: string; guest: string | null; villa: string; checkIn: string; checkOut: string }

/** Bookings a conversation without one may be tied to: its villa's, or else its guest's. */
export async function linkCandidates(org: string, threadId: string): Promise<LinkCandidate[]> {
  return rowsOf<Record<string, string | null>>(
    await requireDb().execute(sql`
      select b.id::text as id, b.booking_code, g.full_name as guest, v.name as villa, b.check_in::text as check_in, b.check_out::text as check_out
        from conversation_threads t
        left join contacts c on c.id = t.contact_id
        join bookings b on b.organization_id = t.organization_id and b.status not in ('cancelled', 'canceled')
        join villas v on v.id = b.villa_id
        left join guests g on g.id = b.guest_id
       where t.id = ${threadId} and t.organization_id = ${org} and t.booking_id is null
         and b.check_out >= ${baliDate()}::date - 60
         and case when t.villa_id is not null then b.villa_id = t.villa_id
                  else b.guest_id = c.linked_guest_id or lower(g.full_name) = lower(coalesce(c.full_name, t.subject)) end
       order by abs(b.check_in - ${baliDate()}::date) limit 30`),
  ).map((r) => ({ id: r.id!, code: r.booking_code!, guest: r.guest, villa: r.villa ?? "", checkIn: r.check_in!, checkOut: r.check_out! }));
}

async function villaOf(org: string, villaId: string | null) {
  if (!villaId) return null;
  const [v] = rowsOf<{ id: string; project_id: string; name: string | null; unit_code: string }>(
    await requireDb().execute(sql`
      select v.id::text as id, v.project_id::text as project_id, v.name, v.unit_code from villas v join projects p on p.id = v.project_id
       where v.id = ${villaId} and p.organization_id = ${org}`),
  );
  return v ? { id: v.id, projectId: v.project_id, name: v.name ?? v.unit_code, code: v.unit_code, bedrooms: null, place: null, coordinates: null } : null;
}

/** Passwords that must not be given to the AI, for the villa of a conversation. */
export async function knownSecrets(org: string, villaId: string | null): Promise<string[]> {
  const villa = await villaOf(org, villaId);
  const wifi = villa ? await wifiOf(villa) : null;
  return wifi ? [wifi.password] : [];
}

const dayWords = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** What the fields of a saved reply stand for in this conversation. */
export async function replyValues(org: string, item: InboxItem): Promise<ReplyValues> {
  const [villa, booking] = await Promise.all([villaOf(org, item.villaId), item.bookingId ? sideBooking(org, item.bookingId, false) : null]);
  const times = villa
    ? (await topicFacts({ organizationId: org, threadId: item.id, fromPlatform: false, guestName: null, villa, booking: null })).times
    : null;
  return {
    // A channel address is not a name.
    guest_first_name: /^[+\d]|@/.test(item.personName ?? "") || item.personName === "Guest" ? null : firstName(item.personName),
    villa: villa?.name,
    check_in_date: booking && dayWords(booking.checkIn),
    check_out_date: booking && dayWords(booking.checkOut),
    check_in_time: times?.checkIn,
    check_out_time: times?.checkOut,
    booking_code: booking?.code,
  };
}

export interface SavedReply { id: string; name: string; text: string }

const textOf = (content: unknown, channel?: string): string => {
  const map = (content ?? {}) as Record<string, string>;
  return map.any ?? (channel ? map[channel] : undefined) ?? Object.values(map)[0] ?? "";
};

export async function listSavedReplies(org: string, channel?: string): Promise<SavedReply[]> {
  const rows = rowsOf<{ id: string; name: string; content_per_channel: unknown }>(
    await requireDb().execute(sql`
      select id::text as id, name, content_per_channel from message_templates
       where organization_id = ${org} and status <> 'archived' order by lower(name) limit 200`),
  );
  return rows.map((r) => ({ id: r.id, name: r.name, text: textOf(r.content_per_channel, channel) })).filter((r) => r.text);
}

export async function threadMessage(org: string, threadId: string, messageId: string) {
  const [m] = rowsOf<{ id: string; direction: string; content_type: string; status: string; text: string | null; translated_text: string | null; translated_language: string | null }>(
    await getDb()!.execute(sql`
      select id::text as id, direction, content_type, status, content_text as text, translated_text, translated_language
        from conversation_messages where id = ${messageId} and thread_id = ${threadId} and organization_id = ${org}`),
  );
  return m ?? null;
}


// --------------------------------------------------------------------------------------------
// Automatic answers
// --------------------------------------------------------------------------------------------

export interface VillaTopics {
  villaId: string;
  name: string;
  messagesOn: boolean;
  topics: Record<Topic, { on: boolean; fact: string | null }>;
}

const MISSING: Record<Topic, string> = {
  wifi: "No Wi-Fi stored, or several networks. Add one in the villa guide.",
  address: "No point on the map. Add it on the villa page.",
  times: "No check-in and check-out times stored. Set them on the listing card or in turnover times.",
  parking: "No parking line in the villa guide that can be quoted.",
};

/** Per villa: what is allowed and which stored fact an answer would come from. Never a password. */
export async function automaticAnswerVillas(org: string): Promise<VillaTopics[]> {
  const db = requireDb();
  const [villas, rules] = await Promise.all([
    db.execute(sql`
      select v.id::text as id, v.project_id::text as "projectId", coalesce(v.name, v.unit_code) as name, v.unit_code as code, v.coordinates,
             exists (
               select 1 from channel_villa_links l left join villa_sales_types t on t.id = l.sales_type_id
                where l.organization_id = ${org} and l.messages_enabled_at is not null
                  and (l.villa_id = v.id
                    or exists (select 1 from villa_sales_type_villas m where t.villa_pool_id is null and m.sales_type_id = t.id and m.villa_id = v.id)
                    or exists (select 1 from villa_pool_members m where m.pool_id = t.villa_pool_id and m.villa_id = v.id))) as "messagesOn"
        from villas v join projects p on p.id = v.project_id
       where p.organization_id = ${org} order by 6 desc, 3 limit 100`),
    db.execute(sql`
      select villa_id::text as "villaId", topic from auto_response_rules
       where organization_id = ${org} and trigger_type = 'topic' and is_active`),
  ]);
  const allowed = new Set(rowsOf<{ villaId: string; topic: string }>(rules).map((r) => `${r.villaId}:${r.topic}`));
  const today = baliDate();
  // A guest who is staying today, so that every stored fact is looked up.
  const staying: ThreadBooking = { id: "", code: "", status: "confirmed", checkIn: today, checkOut: today, nights: 0, adults: null, children: null };
  // Four villas at a time, to spare the connection pool.
  return mapPool(rowsOf<{ id: string; projectId: string; name: string; code: string; coordinates: unknown; messagesOn: boolean }>(villas), 4, async (v) => {
    const facts = await topicFacts(
      { organizationId: org, threadId: "", fromPlatform: true, guestName: null, booking: staying, villa: { ...v, bedrooms: null, place: null } },
      today,
    );
    const fact: Record<Topic, string | null> = {
      wifi: facts.wifi ? `Network "${facts.wifi.network}" with its password` : null,
      address: facts.address ? facts.address.mapUrl : null,
      times: facts.times ? `In from ${facts.times.checkIn}, out by ${facts.times.checkOut}` : null,
      parking: facts.parking,
    };
    return {
      villaId: v.id,
      name: v.name,
      messagesOn: v.messagesOn,
      topics: Object.fromEntries(TOPICS.map((t) => [t, { on: allowed.has(`${v.id}:${t}`), fact: fact[t] ?? null }])) as VillaTopics["topics"],
    };
  });
}

export const missingFact = (topic: Topic): string => MISSING[topic];

export interface DecisionRow {
  id: string;
  at: string;
  decision: string;
  reason: string;
  threadId: string;
  guest: string | null;
  villa: string | null;
}

export async function autoReplyJournal(org: string): Promise<DecisionRow[]> {
  return rowsOf<DecisionRow>(
    await requireDb().execute(sql`
      select d.id::text as id, d.created_at as at, d.decision, d.reason, d.thread_id::text as "threadId",
             t.subject as guest, coalesce(v.name, v.unit_code) as villa
        from auto_reply_decisions d
        join conversation_threads t on t.id = d.thread_id and t.organization_id = d.organization_id
        left join villas v on v.id = d.villa_id
       where d.organization_id = ${org} order by d.created_at desc limit 100`),
  ).map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
}
