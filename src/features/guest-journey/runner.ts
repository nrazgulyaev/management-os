import "server-only";

import { and, eq, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { getDb, requireDb, rowsOf } from "@/lib/db/client";
import { messageTemplates } from "@/lib/db/schema/messaging";
import { operationTasks } from "@/lib/db/schema/operations";
import { recordAuditEvent } from "@/features/audit/services";
import { baliDate } from "@/features/availability/villa-availability";
import { listJobOrganizationIds } from "@/features/jobs/per-org";
import { buildTaskCode } from "@/features/operations/codes";
import { nextDailyCounter } from "@/features/operations/services";
import { googleMapsUrl, readCoordinates } from "@/features/villas/geo";
import { getWorkTools } from "@/features/workspace/tools";
import { isUniqueViolation } from "@/lib/db/errors";
import { queueMessage, whyNotOutgoing } from "@/lib/messaging/outgoing";
import { logger } from "@/lib/observability/logger";
import { outletFor, putQuestion, type Outlet } from "@/features/stay-times/ask";
import { loadStayTimes } from "@/features/stay-times/store";
import { whyNotAsk, type Side } from "@/features/stay-times/stay-times-pure";
import {
  guestJourneyEvents,
  guestJourneyRules,
  guestJourneyRuns,
  guestJourneySuggestions,
  guestReviewRequests,
  type GuestJourneyRule,
} from "@/lib/db/schema/guest-journey";
import { bookings } from "@/lib/db/schema/bookings";
import { guestServices } from "@/lib/db/schema/guest-services";
import { queueNotification } from "@/features/notifications/services";
import {
  buildNotificationDedupeKey,
  calculateScheduledFor,
  dueAt,
  eventAt,
  givesAccess,
  GRACE_HOURS,
  isTooLate,
  matchesConditions,
  placeholderValues,
  renderText,
  type ActionConfig,
  type ActionType,
  type AutomationEvent,
  type BookingFacts,
  type Conditions,
  type Delay,
  resolveAnchorDate,
  ruleAppliesToBooking,
  shouldSkipRule,
  type BookingContext,
  type RuleShape,
} from "./rules-pure";
import {
  buildSuggestionFromRule,
  publicSuggestionLabel,
  type SuggestionType,
} from "./suggestions-pure";
import {
  buildReviewRequestDedupeKey,
  buildReviewRequestUrl,
  pickReviewChannelForBooking,
  reviewRequestCopy,
  shouldRequestReview,
  type ReviewChannel,
} from "./review-pure";
import {
  getActiveStayTokenForBooking,
  getBookingForJourney,
  loadBookingFacts,
  ruleToShape,
} from "./services";

/**
 * The journey runner — deterministic + idempotent.
 *
 * - `ensureJourneyRunsForBooking` materializes one `guest_journey_runs`
 *   row per (booking, active rule) pair, computing `scheduled_for`
 *   from the booking's anchor + the rule's offset.
 * - `runDueGuestJourneyRules` walks pending runs whose
 *   `scheduled_for <= now` and dispatches them.
 * - Each run dispatch may produce: an in-app notification, a
 *   guest-visible suggestion, a journey event, or a review request —
 *   all using stable dedupe keys so re-runs are no-ops.
 */

interface DispatchOutcome {
  status: "executed" | "skipped" | "failed";
  skipReason?: string;
  errorMessage?: string;
  suggestionId?: string;
  notificationQueueId?: string;
}

/** 14:00 and 11:00 in Bali, written as UTC hours. */
const BALI_STAY_HOURS = { defaultCheckInHourUtc: 6, defaultCheckOutHourUtc: 3 };

export async function ensureJourneyRunsForBooking(
  bookingId: string,
): Promise<{ created: number; updated: number; skipped: number }> {
  const db = getDb();
  if (!db) return { created: 0, updated: 0, skipped: 0 };
  const booking = await getBookingForJourney(bookingId);
  if (!booking) return { created: 0, updated: 0, skipped: 0 };
  const stayToken = await getActiveStayTokenForBooking(bookingId);

  const ctx: BookingContext = {
    id: booking.id,
    villaId: booking.villaId,
    projectId: booking.projectId,
    channelKey: booking.channelKey,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    status: booking.status,
    bookingCreatedAt: booking.bookingCreatedAt,
    stayTokenIssuedAt: stayToken?.createdAt ?? null,
    ...BALI_STAY_HOURS,
  };

  // TENANCY: only materialize runs for rules in the BOOKING's org. The booking
  // org is server-derived (getBookingForJourney), so this is safe on both the
  // request path and the cron path — a booking never matches another tenant's
  // rules.
  const activeRules = await db
    .select()
    .from(guestJourneyRules)
    .where(
      and(
        eq(guestJourneyRules.status, "active"),
        eq(guestJourneyRules.actionType, "suggestion"),
        eq(guestJourneyRules.organizationId, booking.organizationId),
      ),
    );

  let created = 0;
  let updated = 0;
  let skipped = 0;
  for (const rule of activeRules) {
    const shape = ruleToShape(rule);
    if (!ruleAppliesToBooking(shape, ctx)) {
      skipped++;
      continue;
    }
    const anchor = resolveAnchorDate(ctx, shape.triggerAnchor);
    const scheduledFor = calculateScheduledFor(anchor, shape.offsetMinutes);

    const [existing] = await db
      .select()
      .from(guestJourneyRuns)
      .where(
        and(
          eq(guestJourneyRuns.bookingId, booking.id),
          eq(guestJourneyRuns.ruleId, rule.id),
        ),
      )
      .limit(1);
    if (existing) {
      if (
        existing.status === "pending" &&
        existing.scheduledFor?.getTime() !== scheduledFor?.getTime()
      ) {
        await db
          .update(guestJourneyRuns)
          .set({
            scheduledFor,
            stayTokenId: stayToken?.id ?? null,
            updatedAt: new Date(),
          })
          .where(eq(guestJourneyRuns.id, existing.id));
        updated++;
      }
      continue;
    }
    await db.insert(guestJourneyRuns).values({
      bookingId: booking.id,
      stayTokenId: stayToken?.id ?? null,
      ruleId: rule.id,
      scheduledFor,
      status: "pending",
    });
    created++;
  }
  return { created, updated, skipped };
}

export interface DueRunRow {
  runId: string;
  bookingId: string;
  ruleId: string;
  scheduledFor: Date | null;
}

export async function listDueJourneyRuns(
  now: Date = new Date(),
  limit = 100,
): Promise<DueRunRow[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select({
      runId: guestJourneyRuns.id,
      bookingId: guestJourneyRuns.bookingId,
      ruleId: guestJourneyRuns.ruleId,
      scheduledFor: guestJourneyRuns.scheduledFor,
    })
    .from(guestJourneyRuns)
    .innerJoin(guestJourneyRules, eq(guestJourneyRules.id, guestJourneyRuns.ruleId))
    .where(
      and(
        eq(guestJourneyRules.actionType, "suggestion"),
        eq(guestJourneyRuns.status, "pending"),
        lte(guestJourneyRuns.scheduledFor, now),
      ),
    )
    .orderBy(guestJourneyRuns.scheduledFor)
    .limit(limit);
  return rows
    .filter((r) => r.bookingId && r.ruleId)
    .map((r) => ({
      runId: r.runId,
      bookingId: r.bookingId!,
      ruleId: r.ruleId!,
      scheduledFor: r.scheduledFor,
    }));
}

/**
 * Dispatch a single (booking, rule) run. Idempotent: if the run is
 * already executed/skipped/failed we return the row as-is.
 */
export async function runGuestJourneyRuleForBooking(
  bookingId: string,
  ruleId: string,
  now: Date = new Date(),
): Promise<DispatchOutcome | null> {
  const db = getDb();
  if (!db) return null;

  const [run] = await db
    .select()
    .from(guestJourneyRuns)
    .where(
      and(
        eq(guestJourneyRuns.bookingId, bookingId),
        eq(guestJourneyRuns.ruleId, ruleId),
      ),
    )
    .limit(1);
  if (!run) return null;
  const [kind] = await db.select({ actionType: guestJourneyRules.actionType }).from(guestJourneyRules).where(eq(guestJourneyRules.id, ruleId));
  if (kind && kind.actionType !== "suggestion") return null;
  if (run.status !== "pending") {
    return {
      status: run.status as DispatchOutcome["status"],
      skipReason: run.skipReason ?? undefined,
      errorMessage: run.errorMessage ?? undefined,
      suggestionId: run.suggestionId ?? undefined,
      notificationQueueId: run.notificationQueueId ?? undefined,
    };
  }

  const [rule] = await db
    .select()
    .from(guestJourneyRules)
    .where(eq(guestJourneyRules.id, ruleId))
    .limit(1);
  const booking = await getBookingForJourney(bookingId);
  if (!rule || !booking) {
    await markRunSkipped(run.id, "missing_rule_or_booking");
    return { status: "skipped", skipReason: "missing_rule_or_booking" };
  }
  // TENANCY: the rule must belong to the same org as the booking. A foreign
  // ruleId (cross-tenant) is never dispatched against this booking. Both orgs
  // are server-derived, so this holds on the cron path too.
  if (rule.organizationId !== booking.organizationId) {
    await markRunSkipped(run.id, "rule_org_mismatch");
    return { status: "skipped", skipReason: "rule_org_mismatch" };
  }
  const stayToken = await getActiveStayTokenForBooking(bookingId);

  const ctx: BookingContext = {
    id: booking.id,
    villaId: booking.villaId,
    projectId: booking.projectId,
    channelKey: booking.channelKey,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    status: booking.status,
    bookingCreatedAt: booking.bookingCreatedAt,
    stayTokenIssuedAt: stayToken?.createdAt ?? null,
    ...BALI_STAY_HOURS,
  };
  const shape = ruleToShape(rule);
  if (!ruleAppliesToBooking(shape, ctx)) {
    await markRunSkipped(run.id, "rule_does_not_apply");
    return { status: "skipped", skipReason: "rule_does_not_apply" };
  }
  const anchor = resolveAnchorDate(ctx, shape.triggerAnchor);
  const scheduledFor = calculateScheduledFor(anchor, shape.offsetMinutes);
  const skip = shouldSkipRule(shape, ctx, scheduledFor, now);
  if (skip) {
    await markRunSkipped(run.id, skip);
    return { status: "skipped", skipReason: skip };
  }

  // 1. Create / upsert the suggestion if the rule has a suggestion
  //    type. Suggestions persist beyond the run so the guest can see
  //    them inside /stay/[token] until they expire.
  let suggestionId: string | undefined;
  if (rule.suggestionType) {
    const serviceKey = await fetchServiceKey(rule.serviceId);
    const draft = buildSuggestionFromRule(
      shape as RuleShape & { payloadJson?: { title?: string } | null },
      {
        ...ctx,
        stayTokenId: stayToken?.id ?? null,
        rawToken: null, // raw token is never persisted server-side; CTAs are token-rewritten on the guest page
        serviceKey,
      },
      scheduledFor,
      computeExpiry(rule.journeyStage as RuleShape["journeyStage"], scheduledFor, ctx),
    );
    const [existingSugg] = await db
      .select()
      .from(guestJourneySuggestions)
      .where(
        and(
          eq(guestJourneySuggestions.bookingId, booking.id),
          eq(guestJourneySuggestions.ruleId, rule.id),
        ),
      )
      .limit(1);
    if (existingSugg) {
      suggestionId = existingSugg.id;
    } else {
      const [inserted] = await db
        .insert(guestJourneySuggestions)
        .values({
          ...draft,
          ownerVisible: false,
        })
        .returning({ id: guestJourneySuggestions.id });
      suggestionId = inserted?.id;
    }
  }

  // 2. Queue the notification if the rule asks for one and we have a
  //    template. Default to in-app for the demo platform.
  let notificationQueueId: string | undefined;
  if (rule.templateKey && rule.channel !== "none") {
    const labels = publicSuggestionLabel(
      (rule.suggestionType ?? "info") as SuggestionType,
    );
    const dedupeKey = buildNotificationDedupeKey(
      booking.id,
      rule.id,
      scheduledFor,
    );
    const result = await queueNotification({
      recipientType: "guest",
      recipientId: stayToken?.id ?? undefined,
      organizationId: booking.organizationId,
      channel: rule.channel === "email" ? "email" : "in_app",
      templateKey: rule.templateKey,
      title: labels.title,
      body: labels.body ?? labels.title,
      payload: {
        bookingCode: booking.bookingCode,
        suggestionType: rule.suggestionType ?? "info",
        suggestionId: suggestionId ?? null,
      },
      priority: normalisePriority(rule.priority),
      dedupeKey,
      scheduledFor: scheduledFor ? scheduledFor.toISOString() : undefined,
    });
    if (result?.notificationId) {
      notificationQueueId = result.notificationId;
    }
  }

  // 3. Append a journey event so the timeline reflects the dispatch.
  await db.insert(guestJourneyEvents).values({
    bookingId: booking.id,
    stayTokenId: stayToken?.id ?? null,
    eventType: "service_suggested",
    sourceType: "rule",
    sourceId: rule.id,
    title: rule.name,
    description: rule.description ?? null,
    severity: "info",
    ownerVisible: false,
    metadataJson: {
      ruleKey: rule.ruleKey,
      stage: rule.journeyStage,
      offsetMinutes: rule.offsetMinutes,
    },
  });

  // 4. Mark the run executed.
  await db
    .update(guestJourneyRuns)
    .set({
      status: "executed",
      executedAt: now,
      suggestionId: suggestionId ?? null,
      notificationQueueId: notificationQueueId ?? null,
      updatedAt: now,
    })
    .where(eq(guestJourneyRuns.id, run.id));

  return {
    status: "executed",
    suggestionId,
    notificationQueueId,
  };
}

export async function runDueGuestJourneyRules(
  limit = 100,
  now: Date = new Date(),
): Promise<{ executed: number; skipped: number; failed: number }> {
  const due = await listDueJourneyRuns(now, limit);
  let executed = 0;
  let skipped = 0;
  let failed = 0;
  for (const row of due) {
    try {
      const out = await runGuestJourneyRuleForBooking(
        row.bookingId,
        row.ruleId,
        now,
      );
      if (!out) continue;
      if (out.status === "executed") executed++;
      else if (out.status === "skipped") skipped++;
      else failed++;
    } catch (err) {
      failed++;
      const message = err instanceof Error ? err.message : "unknown_error";
      const db = getDb();
      if (db) {
        await db
          .update(guestJourneyRuns)
          .set({
            status: "failed",
            errorMessage: message,
            executedAt: now,
            updatedAt: now,
          })
          .where(eq(guestJourneyRuns.id, row.runId));
      }
    }
  }
  const automations = await runAutomations(now);
  return { executed: executed + automations.executed, skipped: skipped + automations.skipped, failed: failed + automations.failed };
}

export async function generateJourneySuggestionsForBooking(
  bookingId: string,
): Promise<{ created: number }> {
  const db = getDb();
  if (!db) return { created: 0 };
  await ensureJourneyRunsForBooking(bookingId);
  const due = await db
    .select()
    .from(guestJourneyRuns)
    .where(
      and(
        eq(guestJourneyRuns.bookingId, bookingId),
        eq(guestJourneyRuns.status, "pending"),
      ),
    );
  let created = 0;
  for (const run of due) {
    if (!run.ruleId || !run.bookingId) continue;
    const out = await runGuestJourneyRuleForBooking(
      run.bookingId,
      run.ruleId,
      new Date(),
    );
    if (out?.suggestionId) created++;
  }
  return { created };
}

/**
 * Re-queue a notification for an existing suggestion (used when an
 * admin manually nudges a guest).
 */
export async function queueJourneyNotificationForSuggestion(
  suggestionId: string,
): Promise<{ notificationId: string | null; suppressed: boolean }> {
  const db = getDb();
  if (!db) return { notificationId: null, suppressed: true };
  const [s] = await db
    .select()
    .from(guestJourneySuggestions)
    .where(eq(guestJourneySuggestions.id, suggestionId))
    .limit(1);
  if (!s || !s.bookingId) return { notificationId: null, suppressed: true };
  const labels = publicSuggestionLabel(
    (s.suggestionType ?? "info") as SuggestionType,
  );
  const dedupeKey = `journey-suggestion:${s.id}`;
  const result = await queueNotification({
    recipientType: "guest",
    recipientId: s.stayTokenId ?? undefined,
    organizationId: (await fetchOrgIdForBooking(s.bookingId)) ?? undefined,
    channel: "in_app",
    templateKey: "guest_journey.in_app_suggestion",
    title: s.title ?? labels.title,
    body: s.body ?? labels.body ?? labels.title,
    payload: { suggestionId: s.id, suggestionType: s.suggestionType },
    priority: normalisePriority(s.priority),
    dedupeKey,
  });
  return {
    notificationId: result?.notificationId ?? null,
    suppressed: result?.status === "suppressed",
  };
}

/**
 * Create-or-update the post-stay review request for a booking. The
 * channel is picked deterministically from the booking's distribution
 * channel.
 */
export async function createReviewRequestForBooking(
  bookingId: string,
  now: Date = new Date(),
): Promise<{ id: string | null; status: string }> {
  const db = getDb();
  if (!db) return { id: null, status: "no_db" };
  const booking = await getBookingForJourney(bookingId);
  if (!booking) return { id: null, status: "no_booking" };
  if (!shouldRequestReview(booking, now)) {
    return { id: null, status: "not_eligible" };
  }
  const channel: ReviewChannel = pickReviewChannelForBooking(booking.channelKey);
  const stayToken = await getActiveStayTokenForBooking(bookingId);
  const url = buildReviewRequestUrl(channel, {
    bookingId: booking.id,
    bookingCode: booking.bookingCode,
    rawToken: null,
    externalReference: booking.externalReference ?? null,
  });

  const [existing] = await db
    .select()
    .from(guestReviewRequests)
    .where(
      and(
        eq(guestReviewRequests.bookingId, booking.id),
        eq(guestReviewRequests.channel, channel),
      ),
    )
    .limit(1);
  if (existing) {
    if (existing.status === "pending") {
      await db
        .update(guestReviewRequests)
        .set({ scheduledFor: now, updatedAt: now })
        .where(eq(guestReviewRequests.id, existing.id));
    }
    return { id: existing.id, status: existing.status };
  }
  const villaId = booking.villaId;
  const projectId = booking.projectId;
  const guestId = await fetchGuestIdForBooking(booking.id);
  const copy = reviewRequestCopy(channel);
  const [inserted] = await db
    .insert(guestReviewRequests)
    .values({
      bookingId: booking.id,
      guestId,
      villaId,
      projectId,
      channel,
      reviewTargetUrl: url,
      requestStage: "initial",
      status: "pending",
      scheduledFor: now,
    })
    .returning({ id: guestReviewRequests.id });
  if (!inserted) return { id: null, status: "insert_failed" };

  // Queue the notification — this is the actual nudge.
  const dedupeKey = buildReviewRequestDedupeKey(booking.id, channel, "initial");
  const result = await queueNotification({
    recipientType: "guest",
    recipientId: stayToken?.id ?? undefined,
    organizationId: booking.organizationId,
    channel: "in_app",
    templateKey:
      channel === "internal_survey"
        ? "guest_journey.review_request_direct"
        : "guest_journey.review_request_ota",
    title: copy.title,
    body: copy.body,
    payload: {
      bookingCode: booking.bookingCode,
      channel,
      reviewUrl: url,
    },
    priority: "normal",
    dedupeKey,
    scheduledFor: now.toISOString(),
  });
  await db
    .update(guestReviewRequests)
    .set({
      notificationQueueId: result?.notificationId ?? null,
      status: "sent",
      sentAt: now,
      updatedAt: now,
    })
    .where(eq(guestReviewRequests.id, inserted.id));
  return { id: inserted.id, status: "sent" };
}

export async function runPostStayReviewRequests(
  limit = 100,
  now: Date = new Date(),
): Promise<{ created: number; skipped: number }> {
  const db = getDb();
  if (!db) return { created: 0, skipped: 0 };
  // Pick checkouts in the last 14 days that have no review request
  // yet.
  const horizonIso = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const candidates = await db
    .select({
      id: bookings.id,
      checkOut: bookings.checkOut,
      status: bookings.status,
    })
    .from(bookings)
    .leftJoin(
      guestReviewRequests,
      eq(guestReviewRequests.bookingId, bookings.id),
    )
    .where(
      and(
        sql`${bookings.checkOut} >= ${horizonIso}`,
        sql`${bookings.checkOut} < ${nowIso(now)}`,
        isNull(guestReviewRequests.id),
      ),
    )
    .limit(limit);
  let created = 0;
  let skipped = 0;
  for (const b of candidates) {
    const out = await createReviewRequestForBooking(b.id, now);
    if (out.id) created++;
    else skipped++;
  }
  return { created, skipped };
}

async function fetchServiceKey(
  serviceId: string | null,
): Promise<string | null> {
  if (!serviceId) return null;
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({ key: guestServices.serviceKey })
    .from(guestServices)
    .where(eq(guestServices.id, serviceId))
    .limit(1);
  return row?.key ?? null;
}

async function fetchGuestIdForBooking(
  bookingId: string,
): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({ guestId: bookings.guestId })
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .limit(1);
  return row?.guestId ?? null;
}

/** Org anchor for a booking — bookings.organization_id (NOT NULL since 0155). */
async function fetchOrgIdForBooking(
  bookingId: string,
): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({ organizationId: bookings.organizationId })
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .limit(1);
  return row?.organizationId ?? null;
}

async function markRunSkipped(runId: string, reason: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  await db
    .update(guestJourneyRuns)
    .set({
      status: "skipped",
      skipReason: reason,
      executedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(guestJourneyRuns.id, runId));
}

function nowIso(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function normalisePriority(
  p: string,
): "low" | "normal" | "high" | "urgent" {
  return p === "low" || p === "high" || p === "urgent" ? p : "normal";
}

function computeExpiry(
  stage: RuleShape["journeyStage"],
  scheduledFor: Date | null,
  ctx: BookingContext,
): Date | null {
  if (!scheduledFor) return null;
  // pre-arrival / arrival-day suggestions expire at check-out.
  if (
    stage === "pre_arrival" ||
    stage === "arrival_day" ||
    stage === "in_stay" ||
    stage === "pre_checkout"
  ) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(ctx.checkOut)) {
      return new Date(`${ctx.checkOut}T11:00:00.000Z`);
    }
    return null;
  }
  // post-stay (review request) expires 30 days after.
  return new Date(scheduledFor.getTime() + 30 * 24 * 60 * 60 * 1000);
}

// ---------------------------------------------------------------------------
// Automations: rules that send a message, create a task or tell the team.
// Nothing is planned ahead: a run is written when its time has come, so a
// paused rule or a cancelled booking has nothing waiting that could still fire.
// ---------------------------------------------------------------------------

/** How long a message waits before it leaves, so that a pause can still stop it. */
const SEND_DELAY_MS = 60_000;
/** A claim this old means the process that took it is gone. */
const STALE_CLAIM_MS = 10 * 60_000;
const NOTIFY_ROLES = ["operations_manager", "property_manager"] as const;

export interface AutomationRule {
  id: string;
  organizationId: string;
  event: AutomationEvent;
  action: ActionType;
  config: ActionConfig;
  conditions: Conditions;
  delay: Delay;
}

export function toAutomationRule(r: GuestJourneyRule): AutomationRule {
  const payload = (r.payloadJson ?? {}) as { delay?: Delay };
  return {
    id: r.id,
    organizationId: r.organizationId,
    event: r.triggerAnchor as AutomationEvent,
    action: r.actionType as ActionType,
    config: (r.actionJson ?? {}) as ActionConfig,
    conditions: (r.conditionsJson ?? {}) as Conditions,
    delay: payload.delay ?? { kind: "offset", minutes: r.offsetMinutes },
  };
}

type Plan =
  | { ok: true; kind: "send_message"; threadId: string; text: string }
  /** A question about a time: also goes to the guest page when there is no conversation. */
  | { ok: true; kind: "ask_time"; side: Side; outlet: Extract<Outlet, { ok: true }>; text: string }
  | { ok: true; kind: "create_task"; title: string; date: string }
  | { ok: true; kind: "notify_team"; title: string; body: string }
  /** `retry`: what stands in the way can still go away while the time allows. */
  | { ok: false; reason: string; retry?: boolean; text?: string };

/** What the rule would do for this booking right now. Reads only: the preview calls it too. */
async function planAction(rule: AutomationRule, b: BookingFacts, due: Date): Promise<Plan> {
  const at = readCoordinates(b.villaCoordinates);
  const values = placeholderValues(b, at ? googleMapsUrl(at) : null);
  const c = rule.config;
  if (rule.action === "send_message") {
    let template = c.text ?? "";
    if (c.templateId) {
      const [t] = await requireDb()
        .select({ content: messageTemplates.contentPerChannel, status: messageTemplates.status })
        .from(messageTemplates)
        .where(and(eq(messageTemplates.id, c.templateId), eq(messageTemplates.organizationId, rule.organizationId)));
      if (!t || t.status === "archived") return { ok: false, reason: "The template of this rule is no longer there." };
      const content = (t.content ?? {}) as Record<string, string>;
      template = content.whatsapp ?? content.email ?? Object.values(content)[0] ?? "";
    }
    const rendered = renderText(template, values);
    if (!rendered.ok) return rendered;
    if (givesAccess(rendered.text)) return { ok: false, reason: "The text holds a code or password. These are never sent automatically." };
    if (c.asks) {
      const times = (await loadStayTimes(rule.organizationId, [b.id]))[b.id];
      const known = times && whyNotAsk(c.asks, times[c.asks], new Date());
      if (known) return { ok: false, text: rendered.text, reason: known };
      const outlet = await outletFor(rule.organizationId, b.id, b.threadId);
      if (!outlet.ok) return { ok: false, retry: true, text: rendered.text, reason: outlet.reason };
      return { ok: true, kind: "ask_time", side: c.asks, outlet, text: rendered.text };
    }
    if (!b.threadId) return { ok: false, retry: true, text: rendered.text, reason: "There is no conversation with this guest, so there is no way to write to them." };
    const blocked = await whyNotOutgoing(rule.organizationId, b.threadId);
    if (blocked) return { ok: false, retry: true, text: rendered.text, reason: blocked };
    return { ok: true, kind: "send_message", threadId: b.threadId, text: rendered.text };
  }
  if (rule.action === "create_task") {
    const rendered = renderText(c.title ?? "", values);
    if (!rendered.ok) return rendered;
    const date = baliDate(due);
    const open = await openTaskFor(requireDb(), rule, b.villaId, date);
    if (open) return { ok: false, text: rendered.text, reason: `A task like this already exists for that day: ${open}.` };
    return { ok: true, kind: "create_task", title: rendered.text, date };
  }
  const title = renderText(c.title ?? "", values);
  if (!title.ok) return title;
  const body = renderText(c.body || c.title || "", values);
  if (!body.ok) return body;
  return { ok: true, kind: "notify_team", title: title.text, body: body.text };
}

type Executor = Pick<ReturnType<typeof requireDb>, "execute">;

async function openTaskFor(db: Executor, rule: AutomationRule, villaId: string, date: string): Promise<string | null> {
  const [t] = rowsOf<{ task_code: string }>(
    await db.execute(sql`
      select task_code from operation_tasks
       where organization_id = ${rule.organizationId} and villa_id = ${villaId} and category = ${rule.config.category ?? "housekeeping"}
         and scheduled_for = ${date} and status not in ('cancelled', 'archived')
       limit 1`),
  );
  return t?.task_code ?? null;
}

export interface PreviewRow {
  bookingId: string;
  bookingCode: string;
  guestName: string | null;
  villaName: string;
  due: Date;
  /** will = acts after switching on; past = its time is gone, nothing is sent for it. */
  when: "past" | "will";
  result: "act" | "skip";
  text: string | null;
  reason: string | null;
}

/** The past 90 and next 30 days of the company's bookings. Writes nothing. */
export async function previewAutomation(rule: AutomationRule, now: Date = new Date()): Promise<PreviewRow[]> {
  const from = now.getTime() - 90 * 86_400_000;
  const to = now.getTime() + 30 * 86_400_000;
  const hits: Array<{ b: BookingFacts; due: Date }> = [];
  for (const b of await loadBookingFacts(rule.organizationId, now)) {
    const at = eventAt(rule.event, b);
    if (!at || !matchesConditions(rule.conditions, b)) continue;
    const due = dueAt(rule.event, rule.delay, at, b);
    if (due.getTime() >= from && due.getTime() <= to) hits.push({ b, due });
  }
  // Upcoming first (soonest first), then the past (latest first).
  hits.sort((x, y) => {
    const [a, c] = [x.due >= now, y.due >= now];
    return a !== c ? (a ? -1 : 1) : a ? +x.due - +y.due : +y.due - +x.due;
  });
  const rows: PreviewRow[] = [];
  for (const { b, due } of hits.slice(0, 200)) {
    const plan = await planAction(rule, b, due);
    rows.push({
      bookingId: b.id,
      bookingCode: b.code,
      guestName: b.guestName,
      villaName: b.villaName,
      due,
      when: due >= now ? "will" : "past",
      result: plan.ok ? "act" : "skip",
      text: plan.ok ? (plan.kind === "send_message" || plan.kind === "ask_time" ? plan.text : plan.kind === "create_task" ? plan.title : plan.body) : (plan.text ?? null),
      reason: plan.ok ? null : plan.reason,
    });
  }
  return rows;
}

/**
 * Stop what a rule prepared and has not left yet. A message the platform
 * connection is sending this very second cannot be taken back.
 */
export async function stopUnsent(organizationId: string, only: { ruleId?: string; cancelledBookings?: boolean }, reason: string): Promise<void> {
  const db = requireDb();
  const mine = sql`
    from guest_journey_runs r join guest_journey_rules u on u.id = r.rule_id join bookings b on b.id = r.booking_id
   where u.organization_id = ${organizationId} and b.organization_id = ${organizationId} and u.action_type <> 'suggestion'
     ${only.ruleId ? sql`and u.id = ${only.ruleId}` : sql``}
     ${only.cancelledBookings ? sql`and b.status in ('cancelled', 'no_show') and u.trigger_anchor <> 'booking_cancelled'` : sql``}`;
  await db.transaction(async (tx) => {
    const stopped = rowsOf<{ id: string }>(
      await tx.execute(sql`
        with waiting as (select r.message_id as id ${mine} and r.message_id is not null),
        -- Queued for a platform and not picked up by the sender yet.
        dropped as (
          update channel_outbox o set status = 'dropped', finished_at = now()
           where o.organization_id = ${organizationId} and o.status = 'pending' and (o.lease_until is null or o.lease_until < now()) and o.attempts = 0
             and o.message_id in (select id from waiting)
          returning o.message_id)
        update conversation_messages m set status = 'cancelled', updated_at = now()
         where m.organization_id = ${organizationId} and m.id in (select id from waiting)
           and (m.status = 'scheduled' or m.id in (select message_id from dropped))
        returning m.id`),
    ).map((x) => x.id);
    for (const id of stopped) {
      await tx.execute(sql`update guest_journey_runs set status = 'skipped', skip_reason = ${reason}, updated_at = now() where message_id = ${id}`);
    }
    await tx.execute(sql`
      update guest_journey_runs set status = 'skipped', skip_reason = ${reason}, updated_at = now()
       where status = 'pending' and id in (select r.id ${mine})`);
  });
}

type Outcome = "executed" | "skipped" | "failed" | null;

async function finishRun(runId: string, set: Partial<typeof guestJourneyRuns.$inferInsert>): Promise<void> {
  await requireDb().update(guestJourneyRuns).set({ ...set, updatedAt: new Date() }).where(eq(guestJourneyRuns.id, runId));
}

/** Write the run without claiming it: waiting for something, or never to happen. */
async function noteRun(rule: AutomationRule, bookingId: string, due: Date, status: "pending" | "skipped", reason: string): Promise<boolean> {
  const rows = rowsOf(
    await requireDb().execute(sql`
      insert into guest_journey_runs as r (booking_id, rule_id, scheduled_for, status, skip_reason)
      values (${bookingId}, ${rule.id}, ${due.toISOString()}::timestamptz, ${status}, ${reason})
      on conflict (booking_id, rule_id) do update set status = excluded.status, skip_reason = excluded.skip_reason, updated_at = now()
        where r.status = 'pending' and r.executed_at is null
      returning id`),
  );
  return rows.length > 0;
}

/** Take the run for this process. Only one can; a rule switched off meanwhile gives nothing. */
async function claimRun(tx: Executor, rule: AutomationRule, bookingId: string, due: Date): Promise<string | null> {
  const [r] = rowsOf<{ id: string }>(
    await tx.execute(sql`
      insert into guest_journey_runs as r (booking_id, rule_id, scheduled_for, status, executed_at)
      select ${bookingId}::uuid, u.id, ${due.toISOString()}::timestamptz, 'pending', now() from guest_journey_rules u where u.id = ${rule.id} and u.status = 'active'
      on conflict (booking_id, rule_id) do update set executed_at = now(), skip_reason = null, scheduled_for = excluded.scheduled_for, updated_at = now()
        where r.status = 'pending' and r.executed_at is null
      returning id`),
  );
  return r?.id ?? null;
}

/**
 * A process stopped between taking a run and writing down the result. The
 * message and the notification are stored before anything leaves, so their
 * absence means nothing was sent and the run is free again.
 */
async function recover(rule: AutomationRule, b: BookingFacts, due: Date, runId: string, claimedAt: Date, now: Date): Promise<Outcome> {
  const db = requireDb();
  const since = new Date(claimedAt.getTime() - 60_000).toISOString();
  if (rule.action === "send_message") {
    const [m] = rowsOf<{ id: string }>(
      await db.execute(sql`
        select m.id from conversation_messages m
         where m.organization_id = ${rule.organizationId} and m.thread_id = ${b.threadId} and m.origin = 'automation' and m.created_at >= ${since}::timestamptz
           and not exists (select 1 from guest_journey_runs r where r.message_id = m.id)
         order by m.created_at limit 1`),
    );
    if (m) {
      await finishRun(runId, { status: "executed", messageId: m.id });
      return "executed";
    }
  }
  if (rule.action === "notify_team") {
    const [n] = rowsOf<{ id: string }>(
      await db.execute(sql`select id from notification_queue where organization_id = ${rule.organizationId} and dedupe_key like ${`automation:${b.id}:${rule.id}:%`} limit 1`),
    );
    if (n) {
      await finishRun(runId, { status: "executed", notificationQueueId: n.id });
      return "executed";
    }
  }
  await db.execute(sql`update guest_journey_runs set executed_at = null where id = ${runId} and status = 'pending' and date_trunc('milliseconds', executed_at) = ${claimedAt.toISOString()}::timestamptz`);
  if (isTooLate(rule.action, due, now)) {
    return (await noteRun(rule, b.id, due, "skipped", `Its time passed more than ${GRACE_HOURS[rule.action]} hours ago.`)) ? "skipped" : null;
  }
  return act(rule, b, due);
}

async function act(rule: AutomationRule, b: BookingFacts, due: Date): Promise<Outcome> {
  const db = requireDb();
  const plan = await planAction(rule, b, due);
  if (!plan.ok) {
    const noted = await noteRun(rule, b.id, due, plan.retry ? "pending" : "skipped", plan.reason);
    return noted && !plan.retry ? "skipped" : null;
  }

  if (plan.kind === "create_task") {
    // The task and the run are written together. The code counter is shared, so try again when two took the same number.
    for (let attempt = 0; ; attempt++) {
      const taskCode = buildTaskCode((await nextDailyCounter("OPS")) + attempt);
      try {
        return await db.transaction(async (tx) => {
          const runId = await claimRun(tx, rule, b.id, due);
          if (!runId) return null;
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`automation-task:${b.villaId}:${plan.date}`}))`);
          const open = await openTaskFor(tx, rule, b.villaId, plan.date);
          if (open) {
            await tx.update(guestJourneyRuns).set({ status: "skipped", skipReason: `A task like this already exists for that day: ${open}.` }).where(eq(guestJourneyRuns.id, runId));
            return "skipped" as const;
          }
          // An assignee who has left the company gets nothing; the task stays open.
          const [who] = rule.config.assigneeId
            ? rowsOf<{ id: string }>(await tx.execute(sql`select id from app_users where id = ${rule.config.assigneeId} and organization_id = ${rule.organizationId}`))
            : [];
          const [task] = await tx
            .insert(operationTasks)
            .values({
              organizationId: rule.organizationId,
              taskCode,
              title: plan.title.slice(0, 200),
              category: rule.config.category ?? "housekeeping",
              priority: rule.config.priority ?? "normal",
              source: "system",
              villaId: b.villaId,
              bookingId: b.id,
              guestId: b.guestId,
              scheduledFor: plan.date,
              dueAt: due,
              assignedTo: who?.id ?? null,
              status: who ? "scheduled" : "open",
            })
            .returning({ id: operationTasks.id });
          await tx.update(guestJourneyRuns).set({ status: "executed", taskId: task.id }).where(eq(guestJourneyRuns.id, runId));
          return "executed" as const;
        });
      } catch (err) {
        if (!isUniqueViolation(err) || attempt >= 4) throw err;
      }
    }
  }

  const runId = await claimRun(db, rule, b.id, due);
  if (!runId) return null;
  if (plan.kind === "notify_team") {
    let first: string | null = null;
    for (const role of NOTIFY_ROLES) {
      const sent = await queueNotification({
        organizationId: rule.organizationId,
        channel: "in_app",
        templateKey: "automation_notice",
        title: plan.title,
        body: plan.body,
        priority: "normal",
        recipientType: "role",
        payload: { recipientRole: role, villaId: b.villaId, href: `/dashboard/bookings/${b.id}` },
        dedupeKey: `automation:${b.id}:${rule.id}:${role}`,
      });
      first ??= sent?.notificationId ?? null;
    }
    await finishRun(runId, { status: "executed", notificationQueueId: first });
    return "executed";
  }
  const sendAfter = new Date(Date.now() + SEND_DELAY_MS);
  const queued =
    plan.kind === "ask_time"
      ? await putQuestion({ organizationId: rule.organizationId, bookingId: b.id, side: plan.side, outlet: plan.outlet, language: b.language, text: plan.text, userId: null, sendAfter })
      : await queueMessage({ organizationId: rule.organizationId, threadId: plan.threadId, text: plan.text, origin: "automation", sendAfter });
  if (!queued.ok) {
    await finishRun(runId, { status: "skipped", skipReason: queued.error });
    return "skipped";
  }
  await finishRun(runId, { status: "executed", messageId: queued.messageId });
  // Paused while we were writing: take it back.
  const [now] = await db.select({ status: guestJourneyRules.status }).from(guestJourneyRules).where(eq(guestJourneyRules.id, rule.id));
  if (now?.status !== "active") await stopUnsent(rule.organizationId, { ruleId: rule.id }, "The rule was paused.");
  return "executed";
}

async function runOrgAutomations(organizationId: string, now: Date) {
  const out = { executed: 0, skipped: 0, failed: 0 };
  const db = requireDb();
  if (!(await getWorkTools(organizationId)).automations) {
    await stopUnsent(organizationId, {}, "Automations were switched off.");
    return out;
  }
  await stopUnsent(organizationId, { cancelledBookings: true }, "The booking was cancelled.");
  const rows = await db
    .select()
    .from(guestJourneyRules)
    .where(and(eq(guestJourneyRules.organizationId, organizationId), eq(guestJourneyRules.status, "active"), ne(guestJourneyRules.actionType, "suggestion")));
  if (rows.length === 0) return out;
  const facts = await loadBookingFacts(organizationId, now);
  const runs = await db
    .select({ id: guestJourneyRuns.id, ruleId: guestJourneyRuns.ruleId, bookingId: guestJourneyRuns.bookingId, status: guestJourneyRuns.status, executedAt: guestJourneyRuns.executedAt })
    .from(guestJourneyRuns)
    .where(inArray(guestJourneyRuns.ruleId, rows.map((r) => r.id)));
  const done = new Map(runs.map((r) => [`${r.bookingId}:${r.ruleId}`, r]));

  for (const row of rows) {
    const rule = toAutomationRule(row);
    const activated = row.activatedAt;
    if (!activated) continue;
    for (const b of facts) {
      const run = done.get(`${b.id}:${rule.id}`);
      if (run && run.status !== "pending") continue;
      const at = eventAt(rule.event, b);
      if (!at || !matchesConditions(rule.conditions, b)) continue;
      const due = dueAt(rule.event, rule.delay, at, b);
      // Only what happens, and falls due, after the rule was switched on.
      if (at <= activated || due <= activated || due > now) continue;
      try {
        let outcome: Outcome = null;
        if (run?.executedAt) {
          if (Date.now() - run.executedAt.getTime() > STALE_CLAIM_MS) outcome = await recover(rule, b, due, run.id, run.executedAt, now);
        } else if (isTooLate(rule.action, due, now)) {
          const plan = run ? await planAction(rule, b, due) : null;
          const why = plan && !plan.ok ? plan.reason : `Its time passed more than ${GRACE_HOURS[rule.action]} hours ago.`;
          if (await noteRun(rule, b.id, due, "skipped", why)) outcome = "skipped";
        } else {
          outcome = await act(rule, b, due);
        }
        if (outcome) out[outcome]++;
        if (outcome === "executed") {
          await recordAuditEvent({ organizationId, actorUserId: null, action: "automation.rule.acted", entityType: "guest_journey_rule", entityId: rule.id, after: { bookingId: b.id, action: rule.action } });
        }
      } catch (err) {
        out.failed++;
        logger.error("automation not carried out", { area: "guest-journey.automation", ruleId: rule.id, bookingId: b.id, error: err instanceof Error ? err.name : "unknown" });
        await noteRun(rule, b.id, due, "pending", "Something went wrong on our side. It will be tried again.");
      }
    }
  }
  return out;
}

export async function runAutomations(now: Date = new Date()): Promise<{ executed: number; skipped: number; failed: number }> {
  const total = { executed: 0, skipped: 0, failed: 0 };
  if (!getDb()) return total;
  for (const organizationId of await listJobOrganizationIds()) {
    try {
      const r = await runOrgAutomations(organizationId, now);
      total.executed += r.executed;
      total.skipped += r.skipped;
      total.failed += r.failed;
    } catch (err) {
      total.failed++;
      logger.error("automations not run for a company", { area: "guest-journey.automation", organizationId, error: err instanceof Error ? err.name : "unknown" });
    }
  }
  return total;
}
