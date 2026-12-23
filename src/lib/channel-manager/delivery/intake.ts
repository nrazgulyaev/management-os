import "server-only";

import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { channelConnections } from "@/lib/db/schema/channel-manager";
import {
  channelRevisions,
  channelTransportAccounts,
  channelVillaLinks,
  type ChannelRevision,
  type ChannelTransportAccount,
} from "@/lib/db/schema/channel-delivery";
import { logger } from "@/lib/observability/logger";
import { handleIncomingReservation } from "../service";
import { openTransport, type TransportFor } from "./accounts";
import { raiseAlert, resolveAlert } from "./alerts";
import type { ChannelTransport } from "./transport";
import { safeErrorText } from "./transport";

/**
 * Bookings in. The change feed is the truth; a webhook only says "look now".
 *
 * Each change is stored first, then acknowledged, then applied. After the
 * acknowledgement the platform side forgets the guest's details, so the order
 * matters: a crash at any point leaves either an unacknowledged change that comes
 * again, or a stored one that is applied on the next round.
 */

const LEASE_SECONDS = 120;
const MAX_PAGES = 20;
const MAX_ATTEMPTS = 50;

export interface IntakeTotals {
  received: number;
  applied: number;
  conflicts: number;
  unmapped: number;
  failed: number;
}

/** Read and apply the changes of one account. Null when another worker is at it. */
export async function pullChanges(accountId: string, opts: { transportFor?: TransportFor } = {}): Promise<IntakeTotals | null> {
  const db = requireDb();
  const startedAt = new Date();
  const [leased] = rowsOf<{ id: string }>(
    await db.execute(sql`
      update channel_transport_accounts set feed_lease_until = now() + make_interval(secs => ${LEASE_SECONDS})
       where id = ${accountId} and status <> 'disabled' and (feed_lease_until is null or feed_lease_until < now())
      returning id`),
  );
  if (!leased) return null;
  const totals: IntakeTotals = { received: 0, applied: 0, conflicts: 0, unmapped: 0, failed: 0 };
  try {
    const [account] = await db.select().from(channelTransportAccounts).where(eq(channelTransportAccounts.id, accountId));
    const transport = (opts.transportFor ?? openTransport)(account);
    let feedError: string | null = null;
    try {
      totals.received = await receive(account, transport);
    } catch (err) {
      // What is already stored can still be applied.
      feedError = safeErrorText(err);
    }
    await applyStored(account, transport, totals);
    await db
      .update(channelTransportAccounts)
      .set(
        feedError
          ? { lastError: feedError, updatedAt: new Date() }
          : { lastFeedAt: startedAt, lastError: null, status: "active", updatedAt: new Date() },
      )
      .where(eq(channelTransportAccounts.id, accountId));
  } finally {
    await db.update(channelTransportAccounts).set({ feedLeaseUntil: null }).where(eq(channelTransportAccounts.id, accountId));
  }
  return totals;
}

async function receive(account: ChannelTransportAccount, transport: ChannelTransport): Promise<number> {
  const db = requireDb();
  const seen = new Set<string>();
  let unanswered: unknown = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const fresh = (await transport.fetchReservationChanges()).filter((c) => !seen.has(c.revisionId));
    if (fresh.length === 0) break;
    for (const c of fresh) {
      seen.add(c.revisionId);
      // Coming again means the acknowledgement was lost, not that it is new.
      await db
        .insert(channelRevisions)
        .values({
          organizationId: account.organizationId,
          accountId: account.id,
          externalRevisionId: c.revisionId,
          externalBookingId: c.bookingId,
          externalPropertyId: c.propertyId,
          channel: c.channel ?? "direct",
          revisedAt: c.revisedAt,
          payload: c.payload,
        })
        .onConflictDoNothing();
      try {
        await transport.acknowledge(c.revisionId);
      } catch (err) {
        // Stored already; it comes again and is answered then. The others must not wait for it.
        unanswered = err;
        continue;
      }
      await db
        .update(channelRevisions)
        .set({ acknowledgedAt: new Date() })
        .where(and(eq(channelRevisions.accountId, account.id), eq(channelRevisions.externalRevisionId, c.revisionId)));
    }
  }
  if (unanswered) throw unanswered;
  return seen.size;
}

async function applyStored(account: ChannelTransportAccount, transport: ChannelTransport, totals: IntakeTotals): Promise<void> {
  const open = await requireDb()
    .select()
    .from(channelRevisions)
    .where(
      and(
        eq(channelRevisions.accountId, account.id),
        inArray(channelRevisions.state, ["received", "failed"]),
        lt(channelRevisions.attempts, MAX_ATTEMPTS),
      ),
    )
    .orderBy(asc(channelRevisions.revisedAt), asc(channelRevisions.receivedAt))
    .limit(200);
  for (const r of open) await applyOne(account, transport, r, totals);
}

async function applyOne(
  account: ChannelTransportAccount,
  transport: ChannelTransport,
  r: ChannelRevision,
  totals: IntakeTotals,
): Promise<void> {
  const db = requireDb();
  const mark = (set: Partial<typeof channelRevisions.$inferInsert>) =>
    db.update(channelRevisions).set(set).where(eq(channelRevisions.id, r.id));

  // Changes can arrive in any order: an older one never overwrites a newer one.
  const [newer] = rowsOf<{ id: string }>(
    await db.execute(sql`
      select id from channel_revisions
       where account_id = ${account.id} and external_booking_id = ${r.externalBookingId} and state = 'applied'
         and revised_at > (select revised_at from channel_revisions where id = ${r.id})
       limit 1`),
  );
  if (newer) {
    await mark({ state: "superseded", appliedAt: new Date() });
    return;
  }

  try {
    const [link] = r.externalPropertyId
      ? await db
          .select()
          .from(channelVillaLinks)
          .where(and(eq(channelVillaLinks.accountId, account.id), eq(channelVillaLinks.externalPropertyId, r.externalPropertyId)))
      : [];
    if (!link) {
      await mark({ state: "unmapped" });
      totals.unmapped++;
      await raiseAlert({
        organizationId: account.organizationId,
        channel: r.channel,
        kind: "unmapped_booking",
        key: r.externalBookingId,
        title: "A channel booking belongs to no villa",
        detail: "It is saved but not in the calendar. Link the listing to a villa and it will be added.",
      });
      return;
    }
    const connectionId = await connectionFor(account, link.villaId, link.externalPropertyId, r.channel ?? "direct");
    const result = await handleIncomingReservation(connectionId, transport.readReservation((r.payload ?? {}) as Record<string, unknown>));
    if (result.outcome === "failed") throw new Error(result.error ?? "The booking could not be saved.");
    await mark({
      state: "applied",
      outcome: result.outcome,
      villaId: link.villaId,
      channelReservationId: result.channelReservationId ?? null,
      appliedAt: new Date(),
      lastError: null,
    });
    totals.applied++;
    await resolveAlert(account.organizationId, "booking_failed", r.externalBookingId);
    await resolveAlert(account.organizationId, "unmapped_booking", r.externalBookingId);
    if (result.outcome === "conflict_pending") {
      totals.conflicts++;
      await raiseAlert({
        organizationId: account.organizationId,
        villaId: link.villaId,
        channel: r.channel,
        kind: "double_booking",
        key: result.channelReservationId!,
        title: "Two bookings for the same nights",
        detail: "A channel booking overlaps with your calendar. Its nights are closed on the other platforms. Decide which one stays.",
      });
    }
  } catch (err) {
    totals.failed++;
    const message = safeErrorText(err);
    await mark({ state: "failed", attempts: r.attempts + 1, lastError: message.slice(0, 500) });
    logger.error("channel booking not applied", {
      area: "channel.intake",
      revision: r.externalRevisionId,
      correlationId: r.correlationId,
      error: message,
    });
    await raiseAlert({
      organizationId: account.organizationId,
      channel: r.channel,
      kind: "booking_failed",
      key: r.externalBookingId,
      title: "A channel booking could not be added to the calendar",
      detail: "It is saved and we keep trying. Check the platform and close these nights by hand if it does not appear soon.",
    });
  }
}

/** The villa's connection for this channel. A booking is proof enough that one exists. */
async function connectionFor(account: ChannelTransportAccount, villaId: string, propertyId: string, channel: string): Promise<string> {
  const db = requireDb();
  const [row] = await db
    .insert(channelConnections)
    .values({
      organizationId: account.organizationId,
      villaId,
      channel,
      externalPropertyId: propertyId,
      status: "connecting",
      transportAccountId: account.id,
    })
    .onConflictDoUpdate({
      target: [channelConnections.organizationId, channelConnections.villaId, channelConnections.channel],
      set: { updatedAt: new Date() },
    })
    .returning({ id: channelConnections.id });
  return row.id;
}

/** After a listing is linked to a villa: its waiting bookings get another try. */
export async function reopenUnmapped(accountId: string, externalPropertyId: string): Promise<void> {
  await requireDb()
    .update(channelRevisions)
    .set({ state: "received" })
    .where(
      and(
        eq(channelRevisions.accountId, accountId),
        eq(channelRevisions.externalPropertyId, externalPropertyId),
        eq(channelRevisions.state, "unmapped"),
      ),
    );
}
