import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  applyState,
  mergeTimeline,
  sortInbox,
  type InboxItem,
  type InboxKind,
  type InboxState,
  type InboxStatus,
  type RawConversation,
  type TimelineEntry,
} from "./inbox-pure";
import { orgOfContact } from "@/lib/tenancy/row-owner";
import { holdChildOwnedByOrg } from "@/features/direct-booking/org-scope";

/**
 * Reads for the management unified inbox. EVERY query takes the organization id as a parameter
 * (callers pass requireOrgId(); never client input) and filters each source table by it - either on
 * the table's own organization_id or through the parent (booking / owner / project) when the column
 * is nullable-legacy.
 */

const PER_SOURCE_LIMIT = 150;
const BOOKING_NOT_CANCELLED = sql`b.status NOT IN ('cancelled','canceled')`;

function d(v: unknown): Date | null {
  if (v === null || v === undefined) return null;
  const x = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(x.getTime()) ? null : x;
}

function trunc(s: string | null, n = 140): string | null {
  if (!s) return null;
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
}

// --------------------------------------------------------------------------------------------
// Source readers (one per store). `onlyId` narrows to a single conversation for the detail view.
// --------------------------------------------------------------------------------------------

interface ThreadRow {
  id: string; primary_channel: string | null; channels_used: string[] | null; subject: string | null;
  last_message_at: unknown; last_inbound_at: unknown; last_outbound_at: unknown; unread_count: number;
  external_identifiers: Record<string, string> | null;
  contact_name: string | null; preview: string | null; last_dir: string | null; last_sender: string | null;
  last_channel: string | null; booking_id: string | null; booking_code: string | null;
  villa_id: string | null; villa_name: string | null; external_thread_id: string | null;
}

async function readThreads(org: string, onlyId?: string): Promise<RawConversation[]> {
  const db = getDb();
  if (!db) return [];
  const idCond = onlyId ? sql`AND t.id = ${onlyId}` : sql``;
  const rows = rowsOf<ThreadRow>(
    await db.execute(sql`
      SELECT t.id::text AS id, t.primary_channel, t.channels_used, t.subject, t.last_message_at, t.last_inbound_at,
             t.last_outbound_at, t.unread_count, t.external_identifiers, t.external_thread_id,
             c.full_name AS contact_name,
             lm.content_text AS preview, lm.direction AS last_dir, lm.sender_user_id::text AS last_sender, lm.channel AS last_channel,
             bk.id::text AS booking_id, bk.booking_code, vl.id::text AS villa_id, vl.name AS villa_name
        FROM conversation_threads t
        LEFT JOIN contacts c ON c.id = t.contact_id AND coalesce(c.organization_id, ${orgOfContact(sql`c.id`)}) = ${org}
        LEFT JOIN LATERAL (
          -- What was written on the platform itself was written by our side.
          SELECT m.content_text, m.direction, coalesce(m.sender_user_id::text, nullif(m.origin, 'auto_reply')) AS sender_user_id, m.channel
            FROM conversation_messages m
           WHERE m.thread_id = t.id AND m.organization_id = ${org}
             AND m.status NOT IN ('scheduled','cancelled') AND m.content_type <> 'system'
           ORDER BY coalesce(m.sent_at, m.received_at, m.created_at) DESC LIMIT 1) lm ON true
        LEFT JOIN LATERAL (
          SELECT b.id, b.booking_code, b.villa_id
            FROM bookings b
           WHERE b.organization_id = ${org}
             AND (b.id = t.booking_id
                  -- Not linked: the contact's nearest stay. A platform conversation is never guessed.
                  OR (t.booking_id IS NULL AND t.external_thread_id IS NULL AND b.guest_id = c.linked_guest_id AND ${BOOKING_NOT_CANCELLED}))
           ORDER BY abs(extract(epoch FROM (b.check_in::timestamp - now()))) LIMIT 1) bk ON true
        LEFT JOIN villas vl ON vl.id = coalesce(t.villa_id, bk.villa_id)
          AND EXISTS (SELECT 1 FROM projects p WHERE p.id = vl.project_id AND p.organization_id = ${org})
       WHERE t.organization_id = ${org} AND t.status NOT IN ('spam','archived') ${idCond}
         AND t.last_message_at IS NOT NULL
       ORDER BY t.last_message_at DESC
       LIMIT ${PER_SOURCE_LIMIT}`),
  );
  return rows.map((r) => {
    // A platform conversation is known by its platform and guest; its identifier means nothing to a person.
    const platform = r.external_thread_id !== null;
    const channel = (platform ? r.primary_channel : r.last_channel) ?? r.primary_channel ?? r.channels_used?.[0] ?? "internal_note";
    const ext = platform ? {} : (r.external_identifiers ?? {});
    const person = platform ? (r.subject ?? "Guest") : (r.contact_name ?? ext[channel] ?? null);
    const lastFrom: RawConversation["lastMessageFrom"] =
      r.last_dir === "inbound" ? "guest" : r.last_dir === "outbound" ? (r.last_sender ? "staff" : "system") : null;
    return {
      kind: "thread" as const,
      id: r.id,
      channel,
      title: platform ? (person as string) : (r.subject ?? r.contact_name ?? ext[channel] ?? "Conversation"),
      personName: person,
      bookingId: r.booking_id,
      bookingCode: r.booking_code,
      villaId: r.villa_id,
      villaName: r.villa_name,
      lastMessageAt: d(r.last_message_at),
      lastMessagePreview: trunc(r.preview),
      lastMessageFrom: lastFrom,
      lastInboundAt: d(r.last_inbound_at),
      lastOutboundAt: d(r.last_outbound_at),
      nativeUnread: Number(r.unread_count) > 0,
    };
  });
}

interface ConciergeRow {
  id: string; title: string | null; booking_id: string | null; booking_code: string | null; guest_name: string | null;
  villa_id: string | null; villa_name: string | null; preview: string | null; last_role: string | null; last_model: string | null;
  last_at: unknown; last_in: unknown; last_out: unknown; handoff_open: boolean;
}

async function readConcierge(org: string, onlyId?: string): Promise<RawConversation[]> {
  const db = getDb();
  if (!db) return [];
  const idCond = onlyId ? sql`AND s.id = ${onlyId}` : sql``;
  const rows = rowsOf<ConciergeRow>(
    await db.execute(sql`
      SELECT s.id::text AS id, s.title, s.booking_id::text AS booking_id, b.booking_code, g.full_name AS guest_name,
             vl.id::text AS villa_id, vl.name AS villa_name,
             lm.content AS preview, lm.role AS last_role, lm.model AS last_model, agg.last_at, agg.last_in, agg.last_out,
             EXISTS (SELECT 1 FROM guest_ai_handoffs h WHERE h.guest_ai_concierge_session_id = s.id
                      AND h.status NOT IN ('resolved','cancelled')) AS handoff_open
        FROM guest_ai_concierge_sessions s
        LEFT JOIN bookings b ON b.id = s.booking_id AND b.organization_id = ${org}
        LEFT JOIN guests g ON g.id = b.guest_id AND coalesce(g.organization_id, b.organization_id) = ${org}
        LEFT JOIN villas vl ON vl.id = b.villa_id
          AND EXISTS (SELECT 1 FROM projects p WHERE p.id = vl.project_id AND p.organization_id = ${org})
        JOIN LATERAL (
          SELECT count(*) AS n, max(m.created_at) AS last_at,
                 max(m.created_at) FILTER (WHERE m.role = 'user') AS last_in,
                 max(m.created_at) FILTER (WHERE m.role = 'assistant') AS last_out
            FROM guest_ai_concierge_messages m WHERE m.session_id = s.id AND m.role <> 'system') agg ON agg.n > 0
        LEFT JOIN LATERAL (
          SELECT m.content, m.role, m.model FROM guest_ai_concierge_messages m
           WHERE m.session_id = s.id AND m.role <> 'system' ORDER BY m.created_at DESC LIMIT 1) lm ON true
       WHERE s.organization_id = ${org} AND s.status <> 'archived' ${idCond}
       ORDER BY agg.last_at DESC
       LIMIT ${PER_SOURCE_LIMIT}`),
  );
  return rows.map((r) => {
    const lastFrom: RawConversation["lastMessageFrom"] =
      r.last_role === "user" ? "guest" : r.last_role === "assistant" ? (r.last_model === "staff" ? "staff" : "ai") : null;
    const awaiting = d(r.last_in) !== null && (d(r.last_out) === null || (d(r.last_in) as Date) > (d(r.last_out) as Date));
    return {
      kind: "concierge" as const,
      id: r.id,
      channel: "concierge",
      title: r.guest_name ?? r.title ?? "Guest stay chat",
      personName: r.guest_name,
      bookingId: r.booking_id,
      bookingCode: r.booking_code,
      villaId: r.villa_id,
      villaName: r.villa_name,
      lastMessageAt: d(r.last_at),
      lastMessagePreview: trunc(r.preview),
      lastMessageFrom: lastFrom,
      lastInboundAt: d(r.last_in),
      lastOutboundAt: d(r.last_out),
      nativeUnread: awaiting,
      needsHuman: Boolean(r.handoff_open),
    };
  });
}

interface DirectRow {
  id: string; booking_id: string | null; booking_code: string | null; request_code: string | null;
  guest_first: string | null; guest_last: string | null; booking_guest: string | null;
  villa_id: string | null; villa_name: string | null; preview: string | null; last_author: string | null;
  last_message_at: unknown; last_guest: unknown; last_staff: unknown; staff_unread: number;
}

async function readDirect(org: string, onlyId?: string): Promise<RawConversation[]> {
  const db = getDb();
  if (!db) return [];
  const idCond = onlyId ? sql`AND th.id = ${onlyId}` : sql``;
  const rows = rowsOf<DirectRow>(
    await db.execute(sql`
      SELECT th.id::text AS id, b.id::text AS booking_id, b.booking_code, r.request_code,
             r.guest_first_name AS guest_first, r.guest_last_name AS guest_last, g.full_name AS booking_guest,
             vl.id::text AS villa_id, vl.name AS villa_name,
             lm.body AS preview, lm.author_type AS last_author,
             th.last_message_at, th.last_guest_message_at AS last_guest, th.last_staff_message_at AS last_staff,
             th.staff_unread_count AS staff_unread
        FROM direct_booking_guest_message_threads th
        LEFT JOIN direct_booking_requests r ON r.id = th.request_id AND r.organization_id = ${org}
        LEFT JOIN bookings b ON b.id = coalesce(th.booking_id, r.booking_id) AND b.organization_id = ${org}
        LEFT JOIN guests g ON g.id = b.guest_id AND coalesce(g.organization_id, b.organization_id) = ${org}
        LEFT JOIN villas vl ON vl.id = coalesce(b.villa_id, r.villa_id)
          AND EXISTS (SELECT 1 FROM projects p WHERE p.id = vl.project_id AND p.organization_id = ${org})
        JOIN LATERAL (
          SELECT m.body, m.author_type FROM direct_booking_guest_messages m
           WHERE m.thread_id = th.id ORDER BY m.created_at DESC LIMIT 1) lm ON true
       WHERE ${holdChildOwnedByOrg(sql`th.organization_id`, sql`th.hold_id`, org)}
         AND th.status NOT IN ('closed','archived') ${idCond}
       ORDER BY th.last_message_at DESC NULLS LAST
       LIMIT ${PER_SOURCE_LIMIT}`),
  );
  return rows.map((r) => {
    const name = [r.guest_first, r.guest_last].filter(Boolean).join(" ") || r.booking_guest || null;
    const lastFrom: RawConversation["lastMessageFrom"] =
      r.last_author === "guest" ? "guest" : r.last_author === "staff" ? "staff" : r.last_author ? "system" : null;
    return {
      kind: "direct" as const,
      id: r.id,
      channel: "direct_booking",
      title: name ?? r.request_code ?? "Direct-booking guest",
      personName: name,
      bookingId: r.booking_id,
      bookingCode: r.booking_code ?? r.request_code,
      villaId: r.villa_id,
      villaName: r.villa_name,
      lastMessageAt: d(r.last_message_at),
      lastMessagePreview: trunc(r.preview),
      lastMessageFrom: lastFrom,
      lastInboundAt: d(r.last_guest),
      lastOutboundAt: d(r.last_staff),
      nativeUnread: Number(r.staff_unread) > 0,
    };
  });
}

interface OwnerRow {
  id: string; subject: string; owner_name: string | null; unread_count: number; last_message_at: unknown;
  preview: string | null; last_actor: string | null; last_in: unknown; last_out: unknown;
}

async function readOwner(org: string, onlyId?: string): Promise<RawConversation[]> {
  const db = getDb();
  if (!db) return [];
  const idCond = onlyId ? sql`AND t.id = ${onlyId}` : sql``;
  const rows = rowsOf<OwnerRow>(
    await db.execute(sql`
      SELECT t.id::text AS id, t.subject, o.display_name AS owner_name, t.unread_count, t.last_message_at,
             lm.body AS preview, lm.actor_kind AS last_actor, agg.last_in, agg.last_out
        FROM owner_threads t
        JOIN owners o ON o.id = t.owner_id AND o.organization_id = ${org}
        JOIN LATERAL (
          SELECT count(*) AS n,
                 max(m.sent_at) FILTER (WHERE m.actor_kind = 'owner') AS last_in,
                 max(m.sent_at) FILTER (WHERE m.actor_kind IN ('mgmt_staff','concierge_agent')) AS last_out
            FROM owner_messages m WHERE m.thread_id = t.id) agg ON agg.n > 0
        LEFT JOIN LATERAL (
          SELECT m.body, m.actor_kind FROM owner_messages m WHERE m.thread_id = t.id ORDER BY m.sent_at DESC LIMIT 1) lm ON true
       WHERE t.organization_id = ${org} AND t.status NOT IN ('resolved','archived') ${idCond}
       ORDER BY t.last_message_at DESC
       LIMIT ${PER_SOURCE_LIMIT}`),
  );
  return rows.map((r) => ({
    kind: "owner" as const,
    id: r.id,
    channel: "owner",
    title: r.subject,
    personName: r.owner_name,
    bookingId: null,
    bookingCode: null,
    villaId: null,
    villaName: null,
    lastMessageAt: d(r.last_message_at),
    lastMessagePreview: trunc(r.preview),
    lastMessageFrom:
      r.last_actor === "owner" ? ("owner" as const) : r.last_actor === "mgmt_staff" ? ("staff" as const)
        : r.last_actor === "concierge_agent" ? ("ai" as const) : r.last_actor ? ("system" as const) : null,
    lastInboundAt: d(r.last_in),
    lastOutboundAt: d(r.last_out),
    nativeUnread: Number(r.unread_count) > 0,
  }));
}

const READERS: Record<InboxKind, (org: string, onlyId?: string) => Promise<RawConversation[]>> = {
  thread: readThreads,
  concierge: readConcierge,
  direct: readDirect,
  owner: readOwner,
};

// --------------------------------------------------------------------------------------------
// State + staff
// --------------------------------------------------------------------------------------------

export async function loadStates(org: string, items: RawConversation[]): Promise<Map<string, InboxState>> {
  const out = new Map<string, InboxState>();
  const db = getDb();
  if (!db || items.length === 0) return out;
  const ids = items.map((i) => i.id);
  const rows = rowsOf<{
    kind: string; source_id: string; status: string; snoozed_until: unknown; assigned_to_user_id: string | null;
    last_read_at: unknown; status_changed_at: unknown;
  }>(
    await db.execute(sql`
      SELECT kind, source_id::text AS source_id, status, snoozed_until, assigned_to_user_id::text AS assigned_to_user_id,
             last_read_at, status_changed_at
        FROM inbox_conversation_state
       WHERE organization_id = ${org} AND source_id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`),
  );
  for (const r of rows) {
    out.set(`${r.kind}:${r.source_id}`, {
      status: r.status as InboxStatus,
      snoozedUntil: d(r.snoozed_until),
      assignedToUserId: r.assigned_to_user_id,
      lastReadAt: d(r.last_read_at),
      statusChangedAt: d(r.status_changed_at),
    });
  }
  return out;
}

export interface StaffOption { id: string; name: string }

export async function listStaff(org: string): Promise<StaffOption[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{ id: string; full_name: string | null; email: string }>(
    await db.execute(sql`
      SELECT id::text AS id, full_name, email FROM app_users
       WHERE organization_id = ${org} AND coalesce(status, 'active') = 'active'
       ORDER BY coalesce(full_name, email) LIMIT 200`),
  );
  return rows.map((r) => ({ id: r.id, name: r.full_name ?? r.email }));
}

export interface InboxList {
  items: InboxItem[];
  villas: { id: string; name: string }[];
  staff: StaffOption[];
}

/** All conversations the viewer may see, merged + state-applied + sorted (filtering happens in the page). */
export async function listInbox(org: string, kinds: readonly InboxKind[], now = new Date()): Promise<InboxList> {
  const [staff, ...sources] = await Promise.all([listStaff(org), ...kinds.map((k) => READERS[k](org))]);
  const raws = sources.flat();
  const states = await loadStates(org, raws);
  const names = new Map(staff.map((s) => [s.id, s.name]));
  const items = sortInbox(
    raws.map((r) => {
      const st = states.get(`${r.kind}:${r.id}`) ?? null;
      return applyState(r, st, st?.assignedToUserId ? (names.get(st.assignedToUserId) ?? null) : null, now);
    }),
  );
  const villaMap = new Map<string, string>();
  for (const i of items) if (i.villaId && i.villaName) villaMap.set(i.villaId, i.villaName);
  return {
    items,
    villas: [...villaMap].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    staff,
  };
}

/** One conversation in this org, state applied. Null when it is not in the org (or not visible). */
export async function getInboxItem(org: string, kind: InboxKind, id: string, now = new Date()): Promise<InboxItem | null> {
  const [raw] = await READERS[kind](org, id);
  if (!raw) return null;
  const states = await loadStates(org, [raw]);
  const st = states.get(`${kind}:${id}`) ?? null;
  const staff = await listStaff(org);
  const name = st?.assignedToUserId ? (staff.find((s) => s.id === st.assignedToUserId)?.name ?? null) : null;
  return applyState(raw, st, name, now);
}

/** Does this conversation exist in this org (ignoring list filters such as native-archived)? */
export async function conversationInOrg(org: string, kind: InboxKind, id: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  let q;
  switch (kind) {
    case "thread":
      q = sql`SELECT 1 FROM conversation_threads WHERE id = ${id} AND organization_id = ${org}`;
      break;
    case "concierge":
      q = sql`SELECT 1 FROM guest_ai_concierge_sessions WHERE id = ${id} AND organization_id = ${org}`;
      break;
    case "owner":
      q = sql`SELECT 1 FROM owner_threads WHERE id = ${id} AND organization_id = ${org}`;
      break;
    case "direct":
      q = sql`SELECT 1 FROM direct_booking_guest_message_threads th
               WHERE th.id = ${id}
                 AND ${holdChildOwnedByOrg(sql`th.organization_id`, sql`th.hold_id`, org)}`;
      break;
  }
  return rowsOf(await db.execute(q)).length > 0;
}

// --------------------------------------------------------------------------------------------
// Timeline
// --------------------------------------------------------------------------------------------

async function timelineThread(org: string, id: string): Promise<TimelineEntry[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{
    id: string; direction: string; text: string | null; at: unknown; status: string; channel: string;
    sender_user_id: string | null; sender_name: string | null; staff_name: string | null; content_type: string;
    origin: string | null; error_message: string | null; send_after: unknown; translated_text: string | null;
    translated_language: string | null; language: string | null;
  }>(
    await db.execute(sql`
      SELECT m.id::text AS id, m.direction, m.content_text AS text,
             coalesce(m.sent_at, m.received_at, CASE WHEN m.status = 'scheduled' THEN m.send_after END, m.created_at) AS at,
             m.status, m.channel, m.sender_user_id::text AS sender_user_id, m.sender_display_name AS sender_name,
             u.full_name AS staff_name, m.content_type, m.origin, m.error_message, m.send_after,
             m.translated_text, m.translated_language, m.language
        FROM conversation_messages m
        LEFT JOIN app_users u ON u.id = m.sender_user_id AND u.organization_id = ${org}
       WHERE m.thread_id = ${id} AND m.organization_id = ${org}
       ORDER BY 4 DESC LIMIT 300`),
  );
  return rows.map((r) => ({
    id: r.id,
    at: d(r.at) ?? new Date(0),
    // A notice of the platform is not the guest, and what was written there was written by our side.
    from: r.content_type === "system" ? "system" : r.direction === "inbound" ? "guest" : r.sender_user_id || r.origin === "platform" ? "staff" : "system",
    authorName: r.content_type === "system" ? null : r.direction === "inbound" ? r.sender_name : (r.staff_name ?? null),
    text: r.text ?? `[${r.content_type}]`,
    deliveryStatus: r.direction === "outbound" ? r.status : null,
    channel: r.channel,
    guest: {
      contentType: r.content_type,
      origin: r.origin,
      error: r.error_message,
      sendAfter: r.status === "scheduled" ? (d(r.send_after)?.toISOString() ?? null) : null,
      translatedText: r.translated_text,
      translatedLanguage: r.translated_language,
      language: r.language,
    },
  }));
}

async function timelineConcierge(id: string): Promise<TimelineEntry[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{ id: string; role: string; model: string | null; content: string; at: unknown }>(
    await db.execute(sql`
      SELECT id::text AS id, role, model, content, created_at AS at
        FROM guest_ai_concierge_messages WHERE session_id = ${id} AND role <> 'system'
       ORDER BY created_at DESC LIMIT 300`),
  );
  return rows.map((r) => ({
    id: r.id,
    at: d(r.at) ?? new Date(0),
    from: r.role === "user" ? "guest" : r.model === "staff" ? "staff" : "ai",
    authorName: null,
    text: r.content,
  }));
}

async function timelineDirect(id: string): Promise<TimelineEntry[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{ id: string; author_type: string; visibility: string; body: string; at: unknown }>(
    await db.execute(sql`
      SELECT id::text AS id, author_type, visibility, body, created_at AS at
        FROM direct_booking_guest_messages WHERE thread_id = ${id}
       ORDER BY created_at DESC LIMIT 300`),
  );
  return rows.map((r) => ({
    id: r.id,
    at: d(r.at) ?? new Date(0),
    from: r.visibility === "internal_only" ? "note" : r.author_type === "guest" ? "guest" : r.author_type === "staff" ? "staff" : "system",
    authorName: r.visibility === "internal_only" ? "Internal (existing note)" : null,
    text: r.body,
  }));
}

async function timelineOwner(org: string, id: string): Promise<TimelineEntry[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{ id: string; actor_kind: string; body: string; at: unknown; staff_name: string | null }>(
    await db.execute(sql`
      SELECT m.id::text AS id, m.actor_kind, m.body, m.sent_at AS at, u.full_name AS staff_name
        FROM owner_messages m
        LEFT JOIN app_users u ON u.id = m.actor_id AND u.organization_id = ${org}
       WHERE m.thread_id = ${id}
       ORDER BY m.sent_at DESC LIMIT 300`),
  );
  return rows.map((r) => ({
    id: r.id,
    at: d(r.at) ?? new Date(0),
    from: r.actor_kind === "owner" ? "owner" : r.actor_kind === "mgmt_staff" ? "staff" : r.actor_kind === "concierge_agent" ? "ai" : "system",
    authorName: r.actor_kind === "mgmt_staff" ? r.staff_name : null,
    text: r.body,
  }));
}

async function listNotes(org: string, kind: InboxKind, id: string): Promise<TimelineEntry[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{ id: string; body: string; at: unknown; author: string | null }>(
    await db.execute(sql`
      SELECT n.id::text AS id, n.body, n.created_at AS at, u.full_name AS author
        FROM inbox_conversation_notes n
        LEFT JOIN app_users u ON u.id = n.author_user_id AND u.organization_id = ${org}
       WHERE n.organization_id = ${org} AND n.kind = ${kind} AND n.source_id = ${id}
       ORDER BY n.created_at DESC LIMIT 100`),
  );
  return rows.map((r) => ({ id: `note-${r.id}`, at: d(r.at) ?? new Date(0), from: "note" as const, authorName: r.author, text: r.body }));
}

/** Merged timeline (messages + internal notes), oldest first. Re-verifies org membership itself. */
export async function loadTimeline(org: string, kind: InboxKind, id: string): Promise<TimelineEntry[]> {
  if (!(await conversationInOrg(org, kind, id))) return [];
  const messages =
    kind === "thread" ? await timelineThread(org, id)
    : kind === "concierge" ? await timelineConcierge(id)
    : kind === "direct" ? await timelineDirect(id)
    : await timelineOwner(org, id);
  return mergeTimeline(messages, await listNotes(org, kind, id));
}

/** Address the reply for a messaging thread should go to: channel of the latest inbound message. */
export async function threadReplyTarget(
  org: string,
  threadId: string,
): Promise<{ channel: string; recipient: string | null; subject: string | null } | null> {
  const db = getDb();
  if (!db) return null;
  const [r] = rowsOf<{
    primary_channel: string | null; channels_used: string[] | null; subject: string | null;
    ext: Record<string, string> | null; in_channel: string | null; in_sender: string | null;
  }>(
    await db.execute(sql`
      SELECT t.primary_channel, t.channels_used, t.subject, t.external_identifiers AS ext,
             lin.channel AS in_channel, lin.sender_external_id AS in_sender
        FROM conversation_threads t
        LEFT JOIN LATERAL (
          SELECT m.channel, m.sender_external_id FROM conversation_messages m
           WHERE m.thread_id = t.id AND m.organization_id = ${org} AND m.direction = 'inbound'
           ORDER BY coalesce(m.received_at, m.sent_at, m.created_at) DESC LIMIT 1) lin ON true
       WHERE t.id = ${threadId} AND t.organization_id = ${org}`),
  );
  if (!r) return null;
  const channel = r.in_channel ?? r.primary_channel ?? r.channels_used?.[0] ?? null;
  if (!channel) return null;
  return { channel, recipient: r.ext?.[channel] ?? r.in_sender ?? null, subject: r.subject };
}
