import "server-only";

import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { after } from "next/server";
import { getDb } from "@/lib/db/client";
import { channelTransportAccounts, channelVillaLinks } from "@/lib/db/schema/channel-delivery";
import { channelCalendarFeeds } from "@/lib/db/schema/integrations";
import { typesOfVillas } from "@/features/sales-types/calendar";
import { logger } from "@/lib/observability/logger";
import { syncCalendarFeed } from "./sync-engine";

/** What was read this recently is not asked again. Also the limit for a stranger who presses "book" in a loop. */
const FRESH_MS = 60_000;
/** Nobody waits longer than this for a slow platform; the last known calendar decides then. */
const WAIT_MS = 4_000;

/**
 * Ask the platforms about a villa right before its nights are promised to
 * someone, so a stay sold there a minute ago is already in the calendar when the
 * nights are checked. Call it BEFORE `withVillaLock`: it takes that lock itself.
 * Tenancy: takes villa ids the caller has already checked against its company,
 * returns nothing, and `syncCalendarFeed` / `pullChanges` keep to the company of the link.
 * Never throws and never refuses: trouble on a platform must not stop a sale here.
 */
export async function askPlatformsNow(villaIds: string | string[]): Promise<void> {
  const db = getDb();
  const ids = [...new Set([villaIds].flat())];
  if (!db || ids.length === 0) return;
  try {
    const before = new Date(Date.now() - FRESH_MS);
    // A villa is also sold through the types it is in.
    const types = await typesOfVillas(db, ids);
    const [feeds, accounts] = await Promise.all([
      // Marked as it is taken, so ten requests at once ask the platform once.
      db
        .update(channelCalendarFeeds)
        .set({ lastSyncedAt: new Date() })
        .where(
          and(
            inArray(channelCalendarFeeds.villaId, ids),
            inArray(channelCalendarFeeds.status, ["active", "error"]),
            or(isNull(channelCalendarFeeds.lastSyncedAt), lt(channelCalendarFeeds.lastSyncedAt, before)),
          ),
        )
        .returning({ id: channelCalendarFeeds.id }),
      db
        .selectDistinct({ id: channelTransportAccounts.id })
        .from(channelVillaLinks)
        .innerJoin(channelTransportAccounts, eq(channelTransportAccounts.id, channelVillaLinks.accountId))
        .where(
          and(
            inArray(channelVillaLinks.unitId, [...ids, ...types]),
            eq(channelTransportAccounts.status, "active"),
            or(isNull(channelTransportAccounts.lastFeedAt), lt(channelTransportAccounts.lastFeedAt, before)),
          ),
        ),
    ]);
    if (feeds.length === 0 && accounts.length === 0) return;
    const work = Promise.allSettled([
      ...feeds.map((f) => syncCalendarFeed(f.id, WAIT_MS)),
      ...accounts.map(async (a) => (await import("@/lib/channel-manager/delivery/intake")).pullChanges(a.id)),
    ]).then((all) => {
      for (const r of all) {
        if (r.status === "rejected") logger.error("platform not asked before a booking", { area: "calendar.fresh", error: r.reason instanceof Error ? r.reason.message : "unknown" });
      }
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([work, new Promise((r) => (timer = setTimeout(r, WAIT_MS)))]);
    clearTimeout(timer);
    try {
      after(() => work); // A late answer is still written down.
    } catch {
      // Not inside a request (jobs, scripts): the process lives on by itself.
    }
  } catch (err) {
    logger.error("platforms not asked before a booking", { area: "calendar.fresh", error: err instanceof Error ? err.message : "unknown" });
  }
}
