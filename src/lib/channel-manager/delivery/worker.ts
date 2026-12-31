import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { channelTransportAccounts, channelVillaLinks } from "@/lib/db/schema/channel-delivery";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { logger } from "@/lib/observability/logger";
import { openTransport, type TransportFor } from "./accounts";
import { notifyNewAlerts, raiseAlert, resolveAlert } from "./alerts";
import { desiredAvailability, desiredRates, HORIZON_NIGHTS, sameLimits, typeSize } from "./desired";
import { dispatchDue, enqueueEverything } from "./dispatcher";
import { pullChanges } from "./intake";
import { dispatchReplies, pullMessages } from "./messages";
import { sendScheduled } from "@/lib/messaging/outgoing";
import { compressNights } from "./ranges";
import type { SalesChannel } from "./transport";
import { safeErrorText } from "./transport";
import { channelConnections } from "@/lib/db/schema/channel-manager";

/**
 * One job, started every minute: send what is due, read bookings, compare each
 * villa once a day, watch for trouble. It looks several times within its minute,
 * so a change leaves within seconds, not at the next minute.
 */

/** A signal from the platform side comes first; this is for signals that got lost. */
const FEED_EVERY_MINUTES = 3;
const MESSAGES_EVERY_MINUTES = 5;
const STUCK_MINUTES = 15;
const PAUSE_MS = 8_000;
const KEEP_PAYLOAD_DAYS = 90;

/** Cheap check for the job route: without an account there is nothing to do. */
export async function hasDeliveryAccounts(): Promise<boolean> {
  const rows = await requireDb().select({ id: channelTransportAccounts.id }).from(channelTransportAccounts).limit(1);
  return rows.length > 0;
}

export async function runDelivery(opts: { budgetMs: number; transportFor?: TransportFor; once?: boolean }) {
  const until = Date.now() + opts.budgetMs;
  const totals = { sent: 0, observed: 0, failed: 0, needsPerson: 0, bookings: 0, conflicts: 0, compared: 0, alerts: 0, guestMessages: 0, replies: 0 };
  do {
    const inbox = await readDueFeeds(opts.transportFor);
    totals.bookings += inbox.applied;
    totals.conflicts += inbox.conflicts;
    // Bookings first: they close nights, and those rows go out right below.
    const out = await dispatchDue({ until, transportFor: opts.transportFor });
    totals.sent += out.sent;
    totals.observed += out.observed;
    totals.failed += out.failed;
    totals.needsPerson += out.needsPerson;
    totals.guestMessages += await readDueMessages(opts.transportFor);
    // Messages whose time has come join the queue, then the queue empties.
    await sendScheduled();
    totals.replies += await dispatchReplies({ until, transportFor: opts.transportFor });
    if (opts.once || Date.now() + PAUSE_MS > until) break;
    await new Promise((r) => setTimeout(r, PAUSE_MS));
  } while (Date.now() < until);
  if (await compareNextVilla(opts.transportFor ?? openTransport)) totals.compared++;
  await watch();
  totals.alerts = await notifyNewAlerts();
  return totals;
}

async function readDueFeeds(transportFor?: TransportFor) {
  const due = rowsOf<{ id: string }>(
    await requireDb().execute(sql`
      select id from channel_transport_accounts
       where status <> 'disabled'
         and (last_feed_at is null or last_feed_at < now() - make_interval(mins => ${FEED_EVERY_MINUTES}) or feed_signal_at > last_feed_at)
       order by (status = 'error'), last_feed_at nulls first limit 10`),
  );
  const sum = { applied: 0, conflicts: 0 };
  for (const a of due) {
    try {
      const r = await pullChanges(a.id, { transportFor });
      sum.applied += r?.applied ?? 0;
      sum.conflicts += r?.conflicts ?? 0;
    } catch (err) {
      // One company's trouble, such as an unreadable key, must not stop the others.
      const error = safeErrorText(err);
      logger.error("channel bookings not read", { area: "channel.intake", accountId: a.id, error });
      await requireDb()
        .update(channelTransportAccounts)
        .set({ status: "error", lastError: error.slice(0, 500), updatedAt: new Date() })
        .where(eq(channelTransportAccounts.id, a.id));
    }
  }
  return sum;
}

async function readDueMessages(transportFor?: TransportFor): Promise<number> {
  const due = rowsOf<{ id: string }>(
    await requireDb().execute(sql`
      select a.id from channel_transport_accounts a
       where a.status = 'active'
         and exists (select 1 from channel_villa_links l where l.account_id = a.id and l.messages_enabled_at is not null)
         and (a.last_messages_at is null or a.last_messages_at < now() - make_interval(mins => ${MESSAGES_EVERY_MINUTES}) or a.feed_signal_at > a.last_messages_at)
       order by a.last_messages_at nulls first limit 10`),
  );
  let received = 0;
  for (const a of due) {
    try {
      received += (await pullMessages(a.id, { transportFor }))?.messages ?? 0;
    } catch (err) {
      logger.error("platform messages not read", { area: "channel.messages", accountId: a.id, error: safeErrorText(err) });
    }
  }
  return received;
}

/**
 * Compare what a platform has with what it should have and send only the
 * difference. One villa a minute, each at most once a day. It also carries what
 * changes by itself: prices that depend on the days left, and the new last night.
 * A type is looked at soon after each midnight: more of its stays keep their villa then.
 */
export async function compareNextVilla(transportFor: TransportFor, onlyUnitId?: string): Promise<boolean> {
  const db = requireDb();
  // Marked first: a villa that fails to compare must not block the others.
  const [claimed] = rowsOf<{ id: string }>(
    await db.execute(sql`
      update channel_villa_links set last_reconciled_at = now()
       where id = (
         select l.id from channel_villa_links l
           join channel_transport_accounts a on a.id = l.account_id
          where l.mode = 'live' and l.sending_stopped_at is null and a.sending_stopped_at is null and a.status = 'active'
            and ${onlyUnitId ? sql`l.unit_id = ${onlyUnitId}` : sql`(l.last_reconciled_at is null or l.last_reconciled_at < now() - interval '24 hours'
              or (l.sales_type_id is not null and l.last_reconciled_at < date_trunc('day', now() at time zone 'Asia/Makassar') at time zone 'Asia/Makassar'))`}
            and not exists (select 1 from channel_outbox o where o.unit_id = l.unit_id and o.status = 'pending' and o.kind in ('availability', 'rates', 'restrictions'))
          order by l.last_reconciled_at nulls first limit 1
          for update of l skip locked)
      returning id`),
  );
  if (!claimed) return false;
  const [{ link, account }] = await db
    .select({ link: channelVillaLinks, account: channelTransportAccounts })
    .from(channelVillaLinks)
    .innerJoin(channelTransportAccounts, eq(channelTransportAccounts.id, channelVillaLinks.accountId))
    .where(eq(channelVillaLinks.id, claimed.id));
  try {
    const transport = transportFor(account);
    const listing = { propertyId: link.externalPropertyId, roomTypeId: link.externalRoomTypeId };
    const range = { from: baliDate(), to: addDaysIso(baliDate(), HORIZON_NIGHTS) };
    const connections = await db
      .select({ channel: channelConnections.channel, plan: channelConnections.externalRatePlanId, stopped: channelConnections.pricesStoppedAt })
      .from(channelConnections)
      .where(and(eq(channelConnections.unitId, link.unitId), eq(channelConnections.transportAccountId, account.id)));
    const priced = connections.filter((c) => c.plan && !c.stopped);
    // The service holds how many villas there are; villas join and leave a pool.
    if (link.salesTypeId) await transport.resizeListing(listing, await typeSize(link));
    const [has, hasRates] = [await transport.readAvailability(listing, range), await transport.readRates(listing, range)];
    const should = await desiredAvailability(db, link, range);
    const wrong = should.filter((n) => (has.get(n.date) ?? 0) !== n.units);
    const ranges = compressNights(wrong, () => true).map((r) => ({ from: r.from, to: r.to }));
    await enqueueEverything({ unit: link, reason: "daily_check", ranges, kinds: ["availability"] });

    const rates = await desiredRates(
      { unit: link, currency: link.currency, channels: priced.map((c) => c.channel as SalesChannel) },
      range,
    );
    let wrongPrices = 0;
    for (const c of priced) {
      const now = hasRates.get(c.plan!) ?? new Map();
      const off = rates.byChannel.get(c.channel as SalesChannel)!.filter((n) => {
        const h = now.get(n.date);
        return !h || !sameLimits(h, n) || (n.priceMinor !== null && h.priceMinor !== n.priceMinor);
      });
      wrongPrices += off.length;
      await enqueueEverything({
        unit: link,
        channel: c.channel,
        reason: "daily_check",
        ranges: compressNights(off, () => true).map((r) => ({ from: r.from, to: r.to })),
        kinds: ["rates"],
      });
    }
    await db.update(channelVillaLinks).set({ lastDriftCount: wrong.length + wrongPrices }).where(eq(channelVillaLinks.id, link.id));
    // The last nights enter the window by themselves. Anything earlier was changed or lost on the way.
    const lost = wrong.filter((n) => n.date < addDaysIso(range.to, -5)).length;
    if (lost > 0) {
      await raiseAlert({
        organizationId: link.organizationId,
        villaId: link.villaId,
        salesTypeId: link.salesTypeId,
        kind: "drift",
        key: link.unitId,
        title: "Free dates on the platforms did not match your calendar",
        detail: `${lost} night(s) were different and are being corrected. If someone edits dates on the platform itself, ask them to use the calendar here.`,
      });
    } else await resolveAlert(link.organizationId, "drift", link.unitId);
    await forgetOld(link);
    return true;
  } catch (err) {
    logger.error("daily channel check failed", {
      area: "channel.check",
      unitId: link.unitId,
      error: safeErrorText(err),
    });
    // Again in an hour, not tomorrow.
    await db.execute(sql`update channel_villa_links set last_reconciled_at = now() - interval '23 hours' where id = ${link.id}`);
    return false;
  }
}

/** Guest details inside raw changes and finished rows do not stay forever. */
async function forgetOld(link: { unitId: string; accountId: string; externalPropertyId: string }): Promise<void> {
  await requireDb().execute(sql`
    update channel_revisions set payload = null
     where account_id = ${link.accountId} and external_property_id = ${link.externalPropertyId} and payload is not null and state in ('applied', 'superseded')
       and received_at < now() - make_interval(days => ${KEEP_PAYLOAD_DAYS})`);
  await requireDb().execute(sql`
    delete from channel_outbox
     where unit_id = ${link.unitId} and status in ('sent', 'observed', 'dropped')
       and finished_at < now() - make_interval(days => ${KEEP_PAYLOAD_DAYS})`);
}

/** Trouble that nobody reports by itself, and alerts that are over. */
export async function watch(): Promise<void> {
  const db = requireDb();
  const stuck = rowsOf<{ organization_id: string; unit_id: string; villa_id: string | null; sales_type_id: string | null; last_error: string | null }>(
    await db.execute(sql`
      select o.organization_id, o.unit_id, o.villa_id, o.sales_type_id, max(o.last_error) as last_error
        from channel_outbox o
        join channel_villa_links l on l.unit_id = o.unit_id
        join channel_transport_accounts a on a.id = l.account_id
       where o.status = 'pending' and o.kind in ('availability', 'rates', 'restrictions') and l.mode = 'live' and l.sending_stopped_at is null and a.sending_stopped_at is null
         and o.created_at < now() - make_interval(mins => ${STUCK_MINUTES})
         and coalesce(l.went_live_at, o.created_at) < now() - make_interval(mins => ${STUCK_MINUTES})
       group by 1, 2, 3, 4`),
  );
  for (const s of stuck) {
    await raiseAlert({
      organizationId: s.organization_id,
      villaId: s.villa_id,
      salesTypeId: s.sales_type_id,
      kind: "sending_stuck",
      key: s.unit_id,
      title: "Changes of a villa are not reaching the platforms",
      detail: s.last_error ?? "Nothing was sent for more than 15 minutes. We keep trying.",
    });
  }
  const lost = rowsOf<{ id: string; organization_id: string; last_error: string | null }>(
    await db.execute(sql`
      select id, organization_id, last_error from channel_transport_accounts
       where status = 'error' or (status = 'active' and coalesce(last_feed_at, created_at) < now() - interval '45 minutes')`),
  );
  for (const a of lost) {
    await raiseAlert({
      organizationId: a.organization_id,
      kind: "disconnected",
      key: a.id,
      title: "The connection to the booking platforms is down",
      detail: "Bookings are not being read. Check the platforms by hand and open the connection settings.",
    });
  }
  const dropped = rowsOf<{ id: string; organization_id: string; villa_id: string | null; sales_type_id: string | null; channel: string }>(
    await db.execute(sql`
      select id, organization_id, villa_id, sales_type_id, channel from channel_connections
       where transport_account_id is not null and status = 'error'`),
  );
  for (const c of dropped) {
    await raiseAlert({
      organizationId: c.organization_id,
      villaId: c.villa_id,
      salesTypeId: c.sales_type_id,
      channel: c.channel,
      kind: "disconnected",
      key: c.id,
      title: "A platform disconnected a villa",
      detail: "It no longer accepts changes from here. Connect it again.",
    });
  }
  const keep = (kind: string, keys: string[]) => sql`
    update channel_alerts set resolved_at = now()
     where resolved_at is null and kind = ${kind}
       and not (dedupe_key = any(${sql`array[${sql.join([sql`''::text`, ...keys.map((k) => sql`${`${kind}:${k}`}`)], sql`, `)}]`}))`;
  await db.execute(keep("sending_stuck", stuck.map((s) => s.unit_id)));
  await db.execute(keep("disconnected", [...lost.map((a) => a.id), ...dropped.map((c) => c.id)]));
  await db.execute(sql`
    update channel_alerts set resolved_at = now()
     where resolved_at is null and kind = 'double_booking'
       and not exists (select 1 from channel_reservations r
                        where r.conflict_pending and channel_alerts.dedupe_key = 'double_booking:' || r.id)`);
}
