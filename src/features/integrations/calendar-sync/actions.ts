"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  bookingConflicts,
  channelCalendarEvents,
  channelCalendarFeeds,
} from "@/lib/db/schema/integrations";
import { villas, projects } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  calendarEventIdSchema,
  conflictIdSchema,
  createCalendarFeedSchema,
  feedIdSchema,
} from "./schema";
import {
  materialiseCalendarEventAsBooking,
  reconcileEventBlock,
  reconcileFeedBlocks,
  syncCalendarFeed,
  type SyncFeedResult,
} from "./sync-engine";

export type { SyncFeedResult };
import type { ActionResult } from "@/features/projects/actions";
import { isConnectedDirectly } from "@/lib/channel-manager/delivery/setup";

const DIRECT_CHANNEL_ERROR =
  "This channel is already connected directly for this villa. A calendar link on top would count its bookings twice.";

// -----------------------------------------------------------------------------
// Feed CRUD
// -----------------------------------------------------------------------------

export async function createCalendarFeedAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("integrations.write");
  const parsed = createCalendarFeedSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const d = parsed.data;

  // TENANCY: a feed SSRF-fetches and materialises events/bookings against its
  // villa. Verify the client-supplied villa belongs to the caller's org
  // (villa → project.organization_id) before attaching, and stamp the org on
  // the row so all downstream reads/writes are scoped.
  const [villaOk] = await db
    .select({ id: villas.id })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(
      and(
        eq(villas.id, d.villaId),
        eq(projects.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!villaOk) return { ok: false, error: "Villa not found." };
  if (await isConnectedDirectly(organizationId, d.villaId, d.bookingChannelId)) {
    return { ok: false, error: DIRECT_CHANNEL_ERROR };
  }

  const [row] = await db
    .insert(channelCalendarFeeds)
    .values({
      organizationId,
      villaId: d.villaId,
      projectId: d.projectId ?? null,
      bookingChannelId: d.bookingChannelId ?? null,
      feedName: d.feedName,
      feedUrl: d.feedUrl,
      feedType: d.feedType,
      syncIntervalMinutes: d.syncIntervalMinutes ?? 180,
      createdBy: me?.id ?? null,
      status: "active",
    })
    .returning({ id: channelCalendarFeeds.id });

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "integrations.calendar_feed.create",
    entityType: "channel_calendar_feed",
    entityId: row.id,
    after: { feedName: d.feedName, feedType: d.feedType, villaId: d.villaId },
  });

  revalidatePath("/dashboard/integrations/calendar-feeds");
  return { ok: true, redirectTo: `/dashboard/integrations/calendar-feeds/${row.id}` };
}

// Stage 10.E.5 — edit a feed's metadata. Re-validates against
// createCalendarFeedSchema; mutates feedName / feedUrl / feedType /
// syncIntervalMinutes / bookingChannelId. Villa / project remain
// editable (rare but legitimate — a feed may be re-pointed at a new
// villa during reorgs). Status transitions stay on pause/resume/
// archive actions.
export async function editCalendarFeedAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("integrations.write");
  const id = String(formData.get("id") ?? "");
  if (!id) return { ok: false, error: "Missing feed id." };
  const parsed = createCalendarFeedSchema.safeParse(
    Object.fromEntries(formData.entries()),
  );
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const d = parsed.data;

  // TENANCY: verify the (re-pointable) villa belongs to the caller's org so a
  // feed can't be aimed at another tenant's villa.
  const [villaOk] = await db
    .select({ id: villas.id })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(
      and(
        eq(villas.id, d.villaId),
        eq(projects.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!villaOk) return { ok: false, error: "Villa not found." };
  if (await isConnectedDirectly(organizationId, d.villaId, d.bookingChannelId)) {
    return { ok: false, error: DIRECT_CHANNEL_ERROR };
  }

  // Scope the UPDATE to the caller's org — a cross-org feed id reads as "not
  // found" and can never have its URL / villa re-written.
  const [row] = await db
    .update(channelCalendarFeeds)
    .set({
      villaId: d.villaId,
      projectId: d.projectId ?? null,
      bookingChannelId: d.bookingChannelId ?? null,
      feedName: d.feedName,
      feedUrl: d.feedUrl,
      feedType: d.feedType,
      syncIntervalMinutes: d.syncIntervalMinutes ?? 180,
    })
    .where(
      and(
        eq(channelCalendarFeeds.id, id),
        eq(channelCalendarFeeds.organizationId, organizationId),
      ),
    )
    .returning({ id: channelCalendarFeeds.id });
  if (!row) return { ok: false, error: "Feed not found." };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "integrations.calendar_feed.update",
    entityType: "channel_calendar_feed",
    entityId: id,
    after: { feedName: d.feedName, feedType: d.feedType, feedUrl: d.feedUrl },
  });
  revalidatePath("/dashboard/integrations/calendar-feeds");
  return { ok: true };
}

async function setFeedStatus(
  formData: FormData,
  next: "active" | "paused" | "archived",
): Promise<ActionResult> {
  await requirePermission("integrations.write");
  const parsed = feedIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing feed id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();

  const [before] = await db
    .select()
    .from(channelCalendarFeeds)
    .where(
      and(
        eq(channelCalendarFeeds.id, parsed.data.id),
        eq(channelCalendarFeeds.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!before) return { ok: false, error: "Feed not found." };
  if (before.status === next) return { ok: true };
  if (next === "active" && (await isConnectedDirectly(organizationId, before.villaId, before.bookingChannelId))) {
    return { ok: false, error: DIRECT_CHANNEL_ERROR };
  }

  await db
    .update(channelCalendarFeeds)
    .set({ status: next })
    .where(
      and(
        eq(channelCalendarFeeds.id, parsed.data.id),
        eq(channelCalendarFeeds.organizationId, organizationId),
      ),
    );
  // CHANNEL-MANAGER-W1 — archiving releases the feed's channel_hold blocks;
  // un-archiving restores them (pause keeps them: last-known reservations).
  if (next === "archived" || before.status === "archived") {
    await reconcileFeedBlocks(parsed.data.id);
  }
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: `integrations.calendar_feed.${next}`,
    entityType: "channel_calendar_feed",
    entityId: parsed.data.id,
    before: { status: before.status },
    after: { status: next },
  });
  revalidatePath("/dashboard/integrations/calendar-feeds");
  revalidatePath(`/dashboard/integrations/calendar-feeds/${parsed.data.id}`);
  return { ok: true };
}

export async function pauseCalendarFeedAction(
  _p: ActionResult | null,
  fd: FormData,
): Promise<ActionResult> {
  return setFeedStatus(fd, "paused");
}
export async function resumeCalendarFeedAction(
  _p: ActionResult | null,
  fd: FormData,
): Promise<ActionResult> {
  return setFeedStatus(fd, "active");
}
export async function archiveCalendarFeedAction(
  _p: ActionResult | null,
  fd: FormData,
): Promise<ActionResult> {
  return setFeedStatus(fd, "archived");
}

// -----------------------------------------------------------------------------
// Sync — fetch + parse + upsert events + conflict detection
// -----------------------------------------------------------------------------

export async function syncAllActiveCalendarFeedsAction(): Promise<
  ActionResult & { results?: SyncFeedResult[] }
> {
  // SESSION-RESOLUTION-1 P5 — return friendly errors instead of letting
  // requirePermission throw bubble up to the framework "Server Components
  // render error" banner. The caller renders the `ok: false` result inline.
  try {
    await requirePermission("bookings.sync");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Permission denied";
    return { ok: false, error: msg };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  // TENANCY: scope "sync all" to the caller's org. Without this a single tenant
  // clicking "Sync all" would fetch/upsert/rewrite EVERY org's feeds + events
  // platform-wide. The cron (runCalendarSyncJob) is the all-orgs path; this
  // button is per-tenant.
  const organizationId = await requireOrgId();
  const feeds = await db
    .select({ id: channelCalendarFeeds.id })
    .from(channelCalendarFeeds)
    .where(
      and(
        // Error feeds are retried too — a manual "Sync all" is the operator
        // asking to try every feed that is not paused / archived.
        inArray(channelCalendarFeeds.status, ["active", "error"]),
        eq(channelCalendarFeeds.organizationId, organizationId),
      ),
    );

  // Per-feed try/catch so one bad feed (malformed iCal, network timeout,
  // PG constraint violation in the upsert path, etc.) doesn't kill the
  // entire run. Every iteration produces a SyncFeedResult — successful or
  // errored — so the UI can show a per-row status summary.
  const results: SyncFeedResult[] = [];
  for (const f of feeds) {
    try {
      results.push(await syncCalendarFeed(f.id));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      results.push({
        feedId: f.id,
        fetched: 0,
        inserted: 0,
        updated: 0,
        cancelled: 0,
        conflicts: 0,
        error: `Unhandled: ${message.slice(0, 200)}`,
      });
    }
  }

  const me = await getCurrentAppUser().catch(() => null);
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "integrations.calendar.sync_all",
    entityType: "channel_calendar_feed",
    entityId: null,
    after: {
      count: feeds.length,
      succeeded: results.filter((r) => !r.error).length,
      failed: results.filter((r) => r.error).length,
    },
  }).catch(() => null);

  revalidatePath("/dashboard/integrations");
  revalidatePath("/dashboard/integrations/calendar-feeds");
  revalidatePath("/dashboard/integrations/calendar-events");
  revalidatePath("/dashboard/integrations/conflicts");
  revalidatePath("/dashboard/bookings/sync");
  return { ok: true, results };
}

export async function syncCalendarFeedAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { result?: SyncFeedResult }> {
  await requirePermission("bookings.sync");
  const parsed = feedIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing feed id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  // TENANCY: scope the tenant-facing entry point (the internal syncCalendarFeed
  // is also called by the cron per-feed, so the org check lives here). Verify
  // the feed belongs to the caller's org before fetching/rewriting it.
  const organizationId = await requireOrgId();
  const [ownFeed] = await db
    .select({ id: channelCalendarFeeds.id })
    .from(channelCalendarFeeds)
    .where(
      and(
        eq(channelCalendarFeeds.id, parsed.data.id),
        eq(channelCalendarFeeds.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!ownFeed) return { ok: false, error: "Feed not found." };

  const result = await syncCalendarFeed(parsed.data.id);
  if (result.error) return { ok: false, error: result.error };

  revalidatePath(`/dashboard/integrations/calendar-feeds/${parsed.data.id}`);
  revalidatePath("/dashboard/integrations/calendar-feeds");
  return { ok: true, result };
}

// -----------------------------------------------------------------------------
// Materialise an event as a booking
// -----------------------------------------------------------------------------

export async function materialiseCalendarEventAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("bookings.conflict.manage");
  const parsed = calendarEventIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing event id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  // TENANCY: the event's org is derived from its feed/villa, not the caller —
  // so without this gate a tenant could pass another org's event id and create
  // a confirmed booking + stamp event.bookingId in that other org. Require the
  // event's parent feed to belong to the caller's org before materialising.
  const organizationId = await requireOrgId();
  const [ownEvent] = await db
    .select({ id: channelCalendarEvents.id })
    .from(channelCalendarEvents)
    .innerJoin(
      channelCalendarFeeds,
      eq(channelCalendarFeeds.id, channelCalendarEvents.feedId),
    )
    .where(
      and(
        eq(channelCalendarEvents.id, parsed.data.id),
        eq(channelCalendarFeeds.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!ownEvent) return { ok: false, error: "Calendar event not found." };

  const result = await materialiseCalendarEventAsBooking(parsed.data.id);
  if (result.error) return { ok: false, error: result.error };

  const me = await getCurrentAppUser();
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "integrations.calendar.materialise_event",
    entityType: "channel_calendar_event",
    entityId: parsed.data.id,
    after: { bookingId: result.bookingId ?? null },
  });

  revalidatePath("/dashboard/integrations/calendar-events");
  revalidatePath("/dashboard/bookings");
  return { ok: true };
}

export async function ignoreCalendarEventAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("bookings.conflict.manage");
  const parsed = calendarEventIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing event id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();

  // TENANCY: scope the UPDATE so a tenant can't mark another org's event as
  // ignored. Match on the event's own org and its parent feed's org so the
  // guard holds even where one column was left unthreaded on legacy rows.
  const [scoped] = await db
    .select({ id: channelCalendarEvents.id })
    .from(channelCalendarEvents)
    .innerJoin(
      channelCalendarFeeds,
      eq(channelCalendarFeeds.id, channelCalendarEvents.feedId),
    )
    .where(
      and(
        eq(channelCalendarEvents.id, parsed.data.id),
        eq(channelCalendarFeeds.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!scoped) return { ok: false, error: "Calendar event not found." };

  await db
    .update(channelCalendarEvents)
    .set({ status: "ignored", conflictStatus: "none", updatedAt: new Date() })
    .where(eq(channelCalendarEvents.id, parsed.data.id));
  await reconcileEventBlock(parsed.data.id);
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "integrations.calendar.ignore_event",
    entityType: "channel_calendar_event",
    entityId: parsed.data.id,
  });
  revalidatePath("/dashboard/integrations/calendar-events");
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Conflict resolution
// -----------------------------------------------------------------------------

export async function resolveBookingConflictAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("bookings.conflict.manage");
  const parsed = conflictIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing conflict id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();

  const [before] = await db
    .select()
    .from(bookingConflicts)
    .where(
      and(
        eq(bookingConflicts.id, parsed.data.id),
        eq(bookingConflicts.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!before) return { ok: false, error: "Conflict not found." };

  await db
    .update(bookingConflicts)
    .set({
      status: "resolved",
      resolvedBy: me?.id ?? null,
      resolvedAt: new Date(),
    })
    .where(
      and(
        eq(bookingConflicts.id, parsed.data.id),
        eq(bookingConflicts.organizationId, organizationId),
      ),
    );

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "integrations.conflict.resolve",
    entityType: "booking_conflict",
    entityId: parsed.data.id,
    before: { status: before.status },
    after: { status: "resolved" },
  });

  revalidatePath("/dashboard/integrations/conflicts");
  return { ok: true };
}

export async function acknowledgeBookingConflictAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("bookings.conflict.manage");
  const parsed = conflictIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing conflict id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();

  const [before] = await db
    .select({ id: bookingConflicts.id })
    .from(bookingConflicts)
    .where(
      and(
        eq(bookingConflicts.id, parsed.data.id),
        eq(bookingConflicts.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!before) return { ok: false, error: "Conflict not found." };

  await db
    .update(bookingConflicts)
    .set({ status: "acknowledged" })
    .where(
      and(
        eq(bookingConflicts.id, parsed.data.id),
        eq(bookingConflicts.organizationId, organizationId),
      ),
    );
  revalidatePath("/dashboard/integrations/conflicts");
  return { ok: true };
}
