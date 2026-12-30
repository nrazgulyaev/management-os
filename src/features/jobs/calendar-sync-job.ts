import "server-only";

import { inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { channelCalendarFeeds } from "@/lib/db/schema/integrations";
import { syncCalendarFeed } from "@/features/integrations/calendar-sync/sync-engine";
import { isFeedDue } from "@/features/integrations/calendar-sync/sync-policy";
import { recordAuditEvent } from "@/features/audit/services";
import type { JobOutcome, JobRunHandle } from "./runner";

const AT_ONCE = 6;

export interface CalendarSyncJobOptions {
  respectFeedInterval?: boolean;
}

/** Cheap check for the job route. Without a database the job itself reports the trouble. */
export async function hasCalendarFeedDue(): Promise<boolean> {
  const db = getDb();
  if (!db) return true;
  const feeds = await db
    .select({
      status: channelCalendarFeeds.status,
      lastSuccessAt: channelCalendarFeeds.lastSuccessAt,
      lastSyncedAt: channelCalendarFeeds.lastSyncedAt,
      syncIntervalMinutes: channelCalendarFeeds.syncIntervalMinutes,
    })
    .from(channelCalendarFeeds);
  return feeds.some((f) => isFeedDue(f, new Date()));
}

/**
 * Walk every active AND error feed and call `syncCalendarFeed` when due
 * (`isFeedDue`: active → interval since last success; error → retried after
 * min(interval, 60m) since the last attempt, so a transient OTA failure no
 * longer stops a feed for good). Per-feed failures
 * never throw — they are captured into the metrics so a single bad URL
 * still lets the others sync.
 */
export async function runCalendarSyncJob(
  handle: JobRunHandle,
  options: CalendarSyncJobOptions = {},
): Promise<JobOutcome> {
  const db = getDb();
  if (!db) {
    return {
      status: "failed",
      summary: "Database is not configured.",
      metrics: { feedsChecked: 0 },
      error: "DB unavailable",
    };
  }

  const respectInterval = options.respectFeedInterval !== false;
  const now = Date.now();

  const feeds = await db
    .select()
    .from(channelCalendarFeeds)
    .where(inArray(channelCalendarFeeds.status, ["active", "error"]));

  let feedsChecked = 0;
  let feedsSynced = 0;
  let feedsSkipped = 0;
  let feedsFailed = 0;
  let eventsUpserted = 0;
  let conflictsCreated = 0;
  const errors: { feedId: string; error: string }[] = [];

  const due = feeds.filter((f) => isFeedDue(f, new Date(now), respectInterval));
  feedsChecked = feeds.length;
  feedsSkipped = feeds.length - due.length;

  const one = async (feed: (typeof feeds)[number]) => {
    try {
      const result = await syncCalendarFeed(feed.id);
      if (result.error) {
        feedsFailed++;
        errors.push({ feedId: feed.id, error: result.error });
        await handle.event("error", `Feed ${feed.feedName} failed: ${result.error}`, {
          feedId: feed.id,
        });
        return;
      }
      feedsSynced++;
      eventsUpserted += result.inserted + result.updated;
      conflictsCreated += result.conflicts;
      // Runs every few minutes: only what changed is worth a line.
      if (result.inserted + result.updated + result.cancelled + result.conflicts > 0) {
        await handle.event("info", `Synced feed ${feed.feedName}`, {
          feedId: feed.id,
          fetched: result.fetched,
          inserted: result.inserted,
          updated: result.updated,
          cancelled: result.cancelled,
          conflicts: result.conflicts,
        });
      }
    } catch (e) {
      feedsFailed++;
      const message = e instanceof Error ? e.message : "unknown error";
      errors.push({ feedId: feed.id, error: message });
      await handle.event("error", `Feed ${feed.feedName} threw: ${message}`, {
        feedId: feed.id,
      });
    }
  };
  // Several at once: one slow platform must not hold up the other villas.
  const queue = [...due];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let f = queue.shift(); f; f = queue.shift()) await one(f);
    }),
  );

  await recordAuditEvent({
    actorUserId: null,
    action: "bookings.sync.cron",
    entityType: "channel_calendar_feed",
    entityId: handle.id,
    after: { feedsChecked, feedsSynced, feedsSkipped, feedsFailed, conflictsCreated },
  });

  const status =
    feedsFailed > 0 && feedsSynced > 0
      ? "partial_success"
      : feedsFailed > 0 && feedsSynced === 0
        ? "failed"
        : "success";

  return {
    status,
    summary: `Checked ${feedsChecked} · synced ${feedsSynced} · skipped ${feedsSkipped} · failed ${feedsFailed}`,
    metrics: {
      feedsChecked,
      feedsSynced,
      feedsSkipped,
      feedsFailed,
      eventsUpserted,
      conflictsCreated,
      errors,
    },
    error: feedsFailed > 0 ? `${feedsFailed} feed(s) failed` : undefined,
  };
}
