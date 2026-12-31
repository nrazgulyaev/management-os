import "server-only";

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  guestJourneyEvents,
  guestJourneyRules,
  guestJourneyRuns,
  guestJourneySuggestions,
  guestReviewRequests,
  type GuestJourneyEvent,
  type GuestJourneyRule,
  type GuestJourneyRun,
  type GuestJourneySuggestion,
  type GuestReviewRequest,
} from "@/lib/db/schema/guest-journey";
import { bookings, bookingChannels, guests } from "@/lib/db/schema/bookings";
import {
  guestStayTokens,
  type GuestStayToken,
} from "@/lib/db/schema/guest-stays";
import { villas } from "@/lib/db/schema/projects";
import { conversationMessages } from "@/lib/db/schema/messaging";
import { operationTasks } from "@/lib/db/schema/operations";
import { rowsOf } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import type { BookingFacts, JourneyStage, RuleShape } from "./rules-pure";

/**
 * Read-only services for the guest journey. Mutations live in
 * `runner.ts` and `actions.ts`. Permission gates are applied at the
 * action layer; this module is a thin DB read facade.
 */

export interface JourneyHubStats {
  activeRules: number;
  pausedRules: number;
  pendingRuns: number;
  failedRuns: number;
  activeSuggestions: number;
  pendingReviewRequests: number;
}

export async function getJourneyHubStats(): Promise<JourneyHubStats> {
  const db = getDb();
  if (!db) {
    return {
      activeRules: 0,
      pausedRules: 0,
      pendingRuns: 0,
      failedRuns: 0,
      activeSuggestions: 0,
      pendingReviewRequests: 0,
    };
  }
  // TENANCY: rules anchor on guest_journey_rules.organization_id (NOT NULL);
  // runs / suggestions / review requests have no org column, so they anchor
  // via an innerJoin to bookings + bookings.organization_id.
  const organizationId = await requireOrgId();
  const rules = await db
    .select({
      status: guestJourneyRules.status,
      count: sql<number>`count(*)::int`,
    })
    .from(guestJourneyRules)
    .where(eq(guestJourneyRules.organizationId, organizationId))
    .groupBy(guestJourneyRules.status);
  const runs = await db
    .select({
      status: guestJourneyRuns.status,
      count: sql<number>`count(*)::int`,
    })
    .from(guestJourneyRuns)
    .innerJoin(bookings, eq(bookings.id, guestJourneyRuns.bookingId))
    .where(eq(bookings.organizationId, organizationId))
    .groupBy(guestJourneyRuns.status);
  const [{ count: activeSuggestions = 0 } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(guestJourneySuggestions)
    .innerJoin(bookings, eq(bookings.id, guestJourneySuggestions.bookingId))
    .where(
      and(
        eq(guestJourneySuggestions.status, "active"),
        eq(bookings.organizationId, organizationId),
      ),
    );
  const [{ count: pendingReviewRequests = 0 } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(guestReviewRequests)
    .innerJoin(bookings, eq(bookings.id, guestReviewRequests.bookingId))
    .where(
      and(
        eq(guestReviewRequests.status, "pending"),
        eq(bookings.organizationId, organizationId),
      ),
    );
  const byRule = (status: string) =>
    rules.find((r) => r.status === status)?.count ?? 0;
  const byRun = (status: string) =>
    runs.find((r) => r.status === status)?.count ?? 0;
  return {
    activeRules: byRule("active"),
    pausedRules: byRule("paused"),
    pendingRuns: byRun("pending"),
    failedRuns: byRun("failed"),
    activeSuggestions,
    pendingReviewRequests,
  };
}

export async function listGuestJourneyRules(opts?: {
  status?: "active" | "paused" | "archived";
  stage?: JourneyStage;
  limit?: number;
}): Promise<GuestJourneyRule[]> {
  const db = getDb();
  if (!db) return [];
  // TENANCY: guest_journey_rules.organization_id is NOT NULL — scope the list.
  const organizationId = await requireOrgId();
  const filters = [
    eq(guestJourneyRules.organizationId, organizationId),
  ] as ReturnType<typeof eq>[];
  if (opts?.status) filters.push(eq(guestJourneyRules.status, opts.status));
  if (opts?.stage) filters.push(eq(guestJourneyRules.journeyStage, opts.stage));
  return db
    .select()
    .from(guestJourneyRules)
    .where(and(...filters))
    .orderBy(
      guestJourneyRules.journeyStage,
      guestJourneyRules.offsetMinutes,
      guestJourneyRules.ruleKey,
    )
    .limit(opts?.limit ?? 200);
}

export async function getGuestJourneyRule(
  id: string,
): Promise<GuestJourneyRule | null> {
  const db = getDb();
  if (!db) return null;
  // TENANCY: a cross-org rule id must read as not-found.
  const organizationId = await requireOrgId();
  const [row] = await db
    .select()
    .from(guestJourneyRules)
    .where(
      and(
        eq(guestJourneyRules.id, id),
        eq(guestJourneyRules.organizationId, organizationId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The stay a row belongs to, in the words people know it by. */
export interface StayOfRow {
  bookingCode: string | null;
  villaId: string | null;
  villaCode: string | null;
  guestName: string | null;
}
const stayColumns = { bookingCode: bookings.bookingCode, villaId: bookings.villaId, villaCode: villas.unitCode, guestName: guests.fullName };

export interface JourneyRunRow extends StayOfRow {
  run: GuestJourneyRun;
  rule: GuestJourneyRule | null;
}

export async function listGuestJourneyRuns(opts?: {
  status?: "pending" | "executed" | "skipped" | "failed";
  bookingId?: string;
  limit?: number;
}): Promise<JourneyRunRow[]> {
  const db = getDb();
  if (!db) return [];
  // TENANCY: guest_journey_runs has no org column; it anchors via its booking.
  // innerJoin bookings + bookings.organization_id scopes the list.
  const organizationId = await requireOrgId();
  const filters = [
    eq(bookings.organizationId, organizationId),
  ] as ReturnType<typeof eq>[];
  if (opts?.status) filters.push(eq(guestJourneyRuns.status, opts.status));
  if (opts?.bookingId)
    filters.push(eq(guestJourneyRuns.bookingId, opts.bookingId));
  const rows = await db
    .select({
      run: guestJourneyRuns,
      rule: guestJourneyRules,
      ...stayColumns,
    })
    .from(guestJourneyRuns)
    .leftJoin(
      guestJourneyRules,
      eq(guestJourneyRules.id, guestJourneyRuns.ruleId),
    )
    .innerJoin(bookings, eq(bookings.id, guestJourneyRuns.bookingId))
    .leftJoin(villas, eq(villas.id, bookings.villaId))
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(...filters))
    .orderBy(desc(guestJourneyRuns.createdAt))
    .limit(opts?.limit ?? 200);
  return rows;
}

export interface SuggestionRow extends StayOfRow {
  suggestion: GuestJourneySuggestion;
}

export async function listGuestJourneySuggestions(opts?: {
  bookingId?: string;
  status?: "active" | "clicked" | "dismissed" | "expired" | "converted";
  limit?: number;
}): Promise<SuggestionRow[]> {
  const db = getDb();
  if (!db) return [];
  // TENANCY: suggestions have no org column; anchor via booking.
  const organizationId = await requireOrgId();
  const filters = [
    eq(bookings.organizationId, organizationId),
  ] as ReturnType<typeof eq>[];
  if (opts?.bookingId)
    filters.push(eq(guestJourneySuggestions.bookingId, opts.bookingId));
  if (opts?.status)
    filters.push(eq(guestJourneySuggestions.status, opts.status));
  const rows = await db
    .select({
      suggestion: guestJourneySuggestions,
      ...stayColumns,
    })
    .from(guestJourneySuggestions)
    .innerJoin(bookings, eq(bookings.id, guestJourneySuggestions.bookingId))
    .leftJoin(villas, eq(villas.id, bookings.villaId))
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(...filters))
    .orderBy(desc(guestJourneySuggestions.createdAt))
    .limit(opts?.limit ?? 200);
  return rows;
}

export async function listGuestVisibleSuggestionsForToken(
  stayTokenId: string,
  now: Date = new Date(),
  limit = 3,
): Promise<GuestJourneySuggestion[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(guestJourneySuggestions)
    .where(
      and(
        eq(guestJourneySuggestions.stayTokenId, stayTokenId),
        eq(guestJourneySuggestions.status, "active"),
      ),
    )
    .orderBy(
      sql`CASE ${guestJourneySuggestions.priority} WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 WHEN 'low' THEN 3 ELSE 9 END`,
      guestJourneySuggestions.suggestedFor,
    )
    .limit(50);
  // Filter visibility in JS (already-active rows whose `expires_at`
  // has passed should not flicker into the rendered set).
  return rows
    .filter((r) => {
      if (r.expiresAt && r.expiresAt.getTime() <= now.getTime()) return false;
      if (r.suggestedFor && r.suggestedFor.getTime() > now.getTime())
        return false;
      return true;
    })
    .slice(0, limit);
}

export async function listGuestJourneyEventsForBooking(
  bookingId: string,
  limit = 100,
): Promise<GuestJourneyEvent[]> {
  const db = getDb();
  if (!db) return [];
  return db
    .select()
    .from(guestJourneyEvents)
    .where(eq(guestJourneyEvents.bookingId, bookingId))
    .orderBy(desc(guestJourneyEvents.eventAt))
    .limit(limit);
}

export interface ReviewRequestRow extends StayOfRow {
  request: GuestReviewRequest;
}

export async function listGuestReviewRequests(opts?: {
  status?: "pending" | "sent" | "clicked" | "completed" | "skipped" | "failed";
  limit?: number;
}): Promise<ReviewRequestRow[]> {
  const db = getDb();
  if (!db) return [];
  // TENANCY: review requests have no org column; anchor via booking.
  const organizationId = await requireOrgId();
  const filters = [
    eq(bookings.organizationId, organizationId),
  ] as ReturnType<typeof eq>[];
  if (opts?.status) filters.push(eq(guestReviewRequests.status, opts.status));
  const rows = await db
    .select({
      request: guestReviewRequests,
      ...stayColumns,
    })
    .from(guestReviewRequests)
    .innerJoin(bookings, eq(bookings.id, guestReviewRequests.bookingId))
    .leftJoin(villas, eq(villas.id, bookings.villaId))
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(...filters))
    .orderBy(desc(guestReviewRequests.createdAt))
    .limit(opts?.limit ?? 200);
  return rows;
}

export interface BookingForJourney {
  id: string;
  /** Org anchor — bookings.organization_id (NOT NULL since 0155). */
  organizationId: string;
  villaId: string;
  projectId: string | null;
  channelKey: string | null;
  externalReference: string | null;
  bookingCode: string;
  checkIn: string;
  checkOut: string;
  status: string;
  bookingCreatedAt: Date | null;
}

/**
 * Fetch the booking + channel key + project id needed by the rule
 * engine. Returns null when the booking does not exist.
 */
export async function getBookingForJourney(
  bookingId: string,
): Promise<BookingForJourney | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({
      id: bookings.id,
      organizationId: bookings.organizationId,
      villaId: bookings.villaId,
      projectId: villas.projectId,
      channelKey: bookingChannels.key,
      externalReference: bookings.sourceReference,
      bookingCode: bookings.bookingCode,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      status: bookings.status,
      bookingCreatedAt: bookings.createdAt,
    })
    .from(bookings)
    .leftJoin(villas, eq(villas.id, bookings.villaId))
    .leftJoin(bookingChannels, eq(bookingChannels.id, bookings.channelId))
    .where(eq(bookings.id, bookingId))
    .limit(1);
  return row ?? null;
}

export interface StayTokenForJourney {
  id: string;
  rawToken: string | null;
  issuedAt: Date | null;
}

/**
 * Fetch the active stay token for a booking (if any). We cannot
 * recover the raw token from the hash — but rules that need to embed
 * the token in CTAs can carry it via the request that triggers them.
 */
export async function getActiveStayTokenForBooking(
  bookingId: string,
): Promise<GuestStayToken | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select()
    .from(guestStayTokens)
    .where(
      and(
        eq(guestStayTokens.bookingId, bookingId),
        eq(guestStayTokens.status, "active"),
      ),
    )
    .orderBy(desc(guestStayTokens.createdAt))
    .limit(1);
  return row ?? null;
}

export function ruleToShape(rule: GuestJourneyRule): RuleShape {
  return {
    id: rule.id,
    ruleKey: rule.ruleKey,
    journeyStage: rule.journeyStage as RuleShape["journeyStage"],
    triggerAnchor: rule.triggerAnchor as RuleShape["triggerAnchor"],
    offsetMinutes: rule.offsetMinutes,
    status: rule.status as RuleShape["status"],
    villaId: rule.villaId,
    projectId: rule.projectId,
    appliesToChannel: rule.appliesToChannel,
    channel: rule.channel,
    templateKey: rule.templateKey,
    suggestionType: rule.suggestionType,
    serviceId: rule.serviceId,
    priority: rule.priority as RuleShape["priority"],
  };
}

// ---------------------------------------------------------------------------
// Automations
// ---------------------------------------------------------------------------

/** The conversation of booking `b` with its guest `g`, as `th.id`. */
export const bookingThreadSql = sql`
        left join lateral (
          select t.id from conversation_threads t
            left join contacts ct on ct.id = t.contact_id
           where t.organization_id = b.organization_id and (
                 t.booking_id = b.id
              or (t.booking_id is null and ct.linked_guest_id = b.guest_id)
              or (t.booking_id is null and length(regexp_replace(coalesce(g.whatsapp, g.phone), '\\D', '', 'g')) >= 8
                  and regexp_replace(t.external_identifiers ->> 'whatsapp', '\\D', '', 'g') = regexp_replace(coalesce(g.whatsapp, g.phone), '\\D', '', 'g')))
           order by coalesce(t.booking_id = b.id, false) desc, t.last_message_at desc nulls last limit 1) th on true`;

/**
 * Stored facts of a company's bookings around today: the one source of events
 * for the preview and the runner. The company is the caller's to prove.
 */
export async function loadBookingFacts(organizationId: string, now: Date = new Date()): Promise<BookingFacts[]> {
  const db = getDb();
  if (!db) return [];
  const since = new Date(now.getTime() - 160 * 86_400_000).toISOString();
  const rows = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      select b.id, b.booking_code, b.status, b.check_in::text as check_in, b.check_out::text as check_out, b.nights,
             v.id as villa_id, v.coordinates,
             case when st.id is not null and b.villa_pinned_at is null and b.status in ('confirmed', 'tentative')
                       and b.check_in > (now() at time zone 'Asia/Makassar')::date + st.settle_days
                  then st.name else v.name end as villa_name,
             to_char(coalesce(l.check_in_from, tp.default_checkin_time), 'HH24:MI') as check_in_time,
             to_char(coalesce(l.check_out_until, tp.default_checkout_time), 'HH24:MI') as check_out_time,
             c.key as channel_key, g.id as guest_id, g.full_name as guest_name, nullif(trim(g.preferred_language), '') as language,
             coalesce(b.is_vip, g.is_vip, false) as vip,
             exists (select 1 from bookings e where e.organization_id = b.organization_id and e.guest_id = b.guest_id and e.id <> b.id
                        and e.status in ('confirmed', 'checked_in', 'checked_out') and e.check_out <= b.check_in) as returning,
             coalesce(cr.reservation_created_at, b.created_at) as created_at,
             case when b.status = 'cancelled' then coalesce(cr.cancellation_date, b.updated_at) end as cancelled_at,
             coalesce(
               (select f.completed_at from booking_checkin_flow f where f.booking_id = b.id),
               (select ci.code_issued_at from checkins ci where ci.booking_id = b.id),
               (select min(a.created_at) from audit_events a where a.entity_id = b.id and a.action in ('booking.status.update', 'booking.update') and a.after ->> 'status' = 'checked_in')
             ) as arrived_at,
             case when b.status = 'checked_out' then
               (select min(a.created_at) from audit_events a where a.entity_id = b.id and a.action in ('booking.status.update', 'booking.update') and a.after ->> 'status' = 'checked_out')
             end as left_at,
             least(
               (select min(t.completed_at) from operation_tasks t where t.booking_id = b.id and t.organization_id = b.organization_id and t.category = 'housekeeping'
                   and t.status in ('completed', 'approved') and t.completed_at >= (b.check_out::timestamp at time zone 'Asia/Makassar')),
               (select min(tn.completed_at) from turnovers tn where tn.source_booking_id = b.id and tn.completed_at >= (b.check_out::timestamp at time zone 'Asia/Makassar'))
             ) as cleaned_at,
             (select min(coalesce(r.received_at, r.created_at)) from guest_reviews r where r.booking_id = b.id) as review_at,
             th.id as thread_id
        from bookings b
        join villas v on v.id = b.villa_id
        left join guests g on g.id = b.guest_id
        left join booking_channels c on c.id = b.channel_id
        left join villa_sales_types st on st.id = b.sales_type_id
        left join villa_listing_profiles l on l.villa_id = v.id and l.organization_id = b.organization_id
        left join org_turnover_policy tp on tp.organization_id = b.organization_id
        left join lateral (select x.reservation_created_at, x.cancellation_date from channel_reservations x
                            where x.internal_booking_id = b.id and x.organization_id = b.organization_id
                            order by x.reservation_created_at limit 1) cr on true
        ${bookingThreadSql}
       where b.organization_id = ${organizationId}
         and (b.check_out >= ${since}::timestamptz::date or b.created_at >= ${since}::timestamptz or b.updated_at >= ${since}::timestamptz)
       order by b.check_in, b.id`),
  );
  const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
  const d = (v: unknown) => (v ? new Date(v as string) : null);
  return rows.map((r) => ({
    id: String(r.id),
    code: String(r.booking_code),
    status: String(r.status),
    checkIn: String(r.check_in),
    checkOut: String(r.check_out),
    nights: Number(r.nights),
    villaId: String(r.villa_id),
    villaName: String(r.villa_name ?? ""),
    villaCoordinates: r.coordinates,
    checkInTime: s(r.check_in_time),
    checkOutTime: s(r.check_out_time),
    channelKey: s(r.channel_key),
    guestId: s(r.guest_id),
    guestName: s(r.guest_name),
    language: s(r.language),
    vip: r.vip === true,
    returning: r.returning === true,
    createdAt: new Date(r.created_at as string),
    cancelledAt: d(r.cancelled_at),
    arrivedAt: d(r.arrived_at),
    leftAt: d(r.left_at),
    cleanedAt: d(r.cleaned_at),
    reviewAt: d(r.review_at),
    threadId: s(r.thread_id),
  }));
}

/** What the builder offers: only what this company's records hold. */
export async function listBuilderOptions(organizationId: string): Promise<{
  villas: Array<{ id: string; name: string }>;
  channels: Array<{ key: string; name: string }>;
  languages: string[];
  templates: Array<{ id: string; name: string }>;
}> {
  const db = getDb();
  if (!db) return { villas: [], channels: [], languages: [], templates: [] };
  const [v, c, l, t] = await Promise.all([
    db.execute(sql`select v.id, v.name from villas v join projects p on p.id = v.project_id where p.organization_id = ${organizationId} and v.status <> 'archived' order by v.name limit 500`),
    db.execute(sql`select distinct c.key, c.name from bookings b join booking_channels c on c.id = b.channel_id where b.organization_id = ${organizationId} order by c.name`),
    db.execute(sql`select distinct trim(preferred_language) as language from guests where organization_id = ${organizationId} and nullif(trim(preferred_language), '') is not null order by 1 limit 40`),
    db.execute(sql`select id, name from message_templates where organization_id = ${organizationId} and status <> 'archived' order by name limit 200`),
  ]);
  return {
    villas: rowsOf<{ id: string; name: string }>(v),
    channels: rowsOf<{ key: string; name: string }>(c),
    languages: rowsOf<{ language: string }>(l).map((x) => x.language),
    templates: rowsOf<{ id: string; name: string }>(t),
  };
}

export interface AutomationHistoryRow {
  id: string;
  bookingId: string;
  bookingCode: string;
  scheduledFor: Date | null;
  status: string;
  reason: string | null;
  messageStatus: string | null;
  messageError: string | null;
  threadId: string | null;
  taskId: string | null;
  taskCode: string | null;
}

/** What one rule did, newest first. */
export async function listAutomationHistory(organizationId: string, ruleId: string, limit = 100): Promise<AutomationHistoryRow[]> {
  const db = getDb();
  if (!db) return [];
  return db
    .select({
      id: guestJourneyRuns.id,
      bookingId: bookings.id,
      bookingCode: bookings.bookingCode,
      scheduledFor: guestJourneyRuns.scheduledFor,
      status: guestJourneyRuns.status,
      reason: sql<string | null>`coalesce(${guestJourneyRuns.skipReason}, ${guestJourneyRuns.errorMessage})`,
      messageStatus: conversationMessages.status,
      messageError: conversationMessages.errorMessage,
      threadId: conversationMessages.threadId,
      taskId: operationTasks.id,
      taskCode: operationTasks.taskCode,
    })
    .from(guestJourneyRuns)
    .innerJoin(bookings, eq(bookings.id, guestJourneyRuns.bookingId))
    .leftJoin(conversationMessages, eq(conversationMessages.id, guestJourneyRuns.messageId))
    .leftJoin(operationTasks, eq(operationTasks.id, guestJourneyRuns.taskId))
    .where(and(eq(bookings.organizationId, organizationId), eq(guestJourneyRuns.ruleId, ruleId)))
    .orderBy(desc(guestJourneyRuns.scheduledFor))
    .limit(limit);
}

/** Suppress an unused-import warning when `inArray` / `isNull` are
 *  reserved for future filters (admin search by status set, etc). */
export const __reserved = { inArray, isNull };
