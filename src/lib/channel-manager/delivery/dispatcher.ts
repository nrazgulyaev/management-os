import "server-only";

import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { channelConnections } from "@/lib/db/schema/channel-manager";
import {
  channelOutbox,
  channelTransportAccounts,
  channelVillaLinks,
  type ChannelOutboxRow,
  type ChannelTransportAccount,
  type ChannelVillaLink,
} from "@/lib/db/schema/channel-delivery";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { typesOfVillas } from "@/features/sales-types/calendar";
import { logger } from "@/lib/observability/logger";
import { openTransport, type TransportFor } from "./accounts";
import { raiseAlert, resolveAlert } from "./alerts";
import { availabilityRanges, desiredAvailability, desiredRates, HORIZON_NIGHTS, rateRanges } from "./desired";
import { MAX_ATTEMPTS, covers, mergeRanges, overlaps, retryDelayMs } from "./ranges";
import type { SalesUnit } from "./desired";
import type { NightRange, RateRange, RejectedItem, SalesChannel, SendResult } from "./transport";
import { safeErrorText } from "./transport";

/**
 * Empties the outbox, villa by villa. A type of identical villas counts as one
 * "villa" here: one listing, one lease, one queue (`unitId`).
 *
 * - One worker per villa: a lease in the database, not a lock held while the
 *   network answers, so it is safe behind the connection pooler.
 * - Availability goes first. Prices wait until it has arrived.
 * - A row names dates, never values. Values are worked out here, so an old row can
 *   not bring back an old state, and ten changes of a night are one request.
 * - A villa in observation gets everything worked out and nothing sent.
 */

const LEASE_SECONDS = 120;
/** A refusal comes back the same until somebody changes something: no automatic retry. */
const NEVER = new Date("9999-01-01T00:00:00Z");
const ARI = ["availability", "rates", "restrictions"] as const;

interface Claimed {
  link: ChannelVillaLink;
  account: ChannelTransportAccount;
}

export interface DispatchTotals {
  villas: number;
  sent: number;
  observed: number;
  failed: number;
  needsPerson: number;
}

/** With `villaIds` only those villas, and the types they are in, are looked at. */
export async function dispatchDue(opts: { until: number; transportFor?: TransportFor; villaIds?: string[] }): Promise<DispatchTotals> {
  const totals: DispatchTotals = { villas: 0, sent: 0, observed: 0, failed: 0, needsPerson: 0 };
  // Rows that ran out of attempts during an outage are asked again every hour, so
  // the queue empties by itself once the other side is back. Refusals are not.
  await requireDb().execute(sql`
    update channel_outbox set status = 'pending', finished_at = null
     where status = 'needs_person' and next_attempt_at <= now() and kind in ('availability', 'rates', 'restrictions')`);
  const only = opts.villaIds && [...opts.villaIds, ...(await typesOfVillas(requireDb(), opts.villaIds))];
  while (Date.now() < opts.until) {
    const batch = await claimVillas(4, only);
    if (batch.length === 0) break;
    // Villas do not depend on each other; a slow one must not hold up the rest.
    await Promise.all(
      batch.map(async (c) => {
        totals.villas++;
        try {
          await sendVilla(c, opts.transportFor ?? openTransport, totals);
        } catch (err) {
          totals.failed++;
          logger.error("channel sending failed", {
            area: "channel.outbox",
            unitId: c.link.unitId,
            error: safeErrorText(err),
          });
          await postpone(c.link.unitId, "internal", "Something went wrong on our side. Trying again.");
        } finally {
          await releaseVilla(c.link);
        }
      }),
    );
  }
  return totals;
}

/** Villas with something due, oldest first. Stopped ones keep their rows and wait. */
async function claimVillas(limit: number, only?: string[]): Promise<Claimed[]> {
  const db = requireDb();
  const token = randomUUID();
  const ids = rowsOf<{ id: string }>(
    await db.execute(sql`
      update channel_villa_links set lease_token = ${token}, lease_until = now() + make_interval(secs => ${LEASE_SECONDS})
       where id in (
         select l.id
           from channel_villa_links l
           join channel_transport_accounts a on a.id = l.account_id
          where (l.lease_until is null or l.lease_until < now())
            ${only ? sql`and l.unit_id in (${sql.join(only.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
            and l.sending_stopped_at is null and a.sending_stopped_at is null and a.status <> 'disabled'
            and exists (select 1 from channel_outbox o
                         where o.unit_id = l.unit_id and o.status = 'pending' and o.next_attempt_at <= now()
                           and o.kind in ('availability', 'rates', 'restrictions'))
          order by (select min(o.next_attempt_at) from channel_outbox o where o.unit_id = l.unit_id and o.status = 'pending' and o.kind in ('availability', 'rates', 'restrictions'))
          limit ${limit}
          for update of l skip locked)
      returning id`),
  ).map((r) => r.id);
  if (ids.length === 0) return [];
  return db
    .select({ link: channelVillaLinks, account: channelTransportAccounts })
    .from(channelVillaLinks)
    .innerJoin(channelTransportAccounts, eq(channelTransportAccounts.id, channelVillaLinks.accountId))
    .where(inArray(channelVillaLinks.id, ids));
}

/** The same lease for a person's action. Null when the villa stays busy. */
export async function leaseVilla(linkId: string): Promise<ChannelVillaLink | null> {
  for (let i = 0; i < 10; i++) {
    const [link] = await requireDb()
      .update(channelVillaLinks)
      .set({ leaseToken: randomUUID(), leaseUntil: sql`now() + interval '5 minutes'` })
      .where(and(eq(channelVillaLinks.id, linkId), sql`(${channelVillaLinks.leaseUntil} is null or ${channelVillaLinks.leaseUntil} < now())`))
      .returning();
    if (link) return link;
    await new Promise((r) => setTimeout(r, 1_500));
  }
  return null;
}

export async function releaseVilla(link: ChannelVillaLink): Promise<void> {
  await requireDb()
    .update(channelVillaLinks)
    .set({ leaseToken: null, leaseUntil: null })
    .where(and(eq(channelVillaLinks.id, link.id), eq(channelVillaLinks.leaseToken, link.leaseToken!)));
}

const window = (): NightRange => ({ from: baliDate(), to: addDaysIso(baliDate(), HORIZON_NIGHTS) });

/** The nights of these rows, inside what platforms accept. A row without dates means everything. */
function nightsOf(rows: ChannelOutboxRow[]): NightRange[] {
  const w = window();
  return mergeRanges(
    rows
      .map((r) => ({
        from: !r.dateFrom || r.dateFrom < w.from ? w.from : r.dateFrom,
        to: !r.dateTo || r.dateTo > w.to ? w.to : r.dateTo,
      }))
      .filter((r) => r.from < r.to),
  );
}

async function sendVilla(c: Claimed, transportFor: TransportFor, totals: DispatchTotals): Promise<void> {
  const db = requireDb();
  const due = await db
    .select()
    .from(channelOutbox)
    .where(
      and(
        eq(channelOutbox.unitId, c.link.unitId),
        eq(channelOutbox.status, "pending"),
        inArray(channelOutbox.kind, [...ARI]),
        sql`${channelOutbox.nextAttemptAt} <= now()`,
      ),
    );
  const availability = due.filter((r) => r.kind === "availability");
  const rates = due.filter((r) => r.kind !== "availability");
  const listing = { propertyId: c.link.externalPropertyId, roomTypeId: c.link.externalRoomTypeId };
  const live = c.link.mode === "live";
  const transport = live ? transportFor(c.account) : null;

  if (availability.length > 0) {
    const ranges = (
      await Promise.all(nightsOf(availability).map((r) => desiredAvailability(db, c.link, r)))
    ).flatMap(availabilityRanges);
    const result = transport ? await transport.pushAvailability(listing, ranges) : null;
    const summary = {
      ranges: ranges.length,
      closed: ranges.filter((r) => r.units === 0).slice(0, 50).map((r) => [r.from, r.to]),
    };
    const arrived = await settle(c, availability, result, summary, totals);
    // A price on a night that may still look free is worse than a late price.
    if (!arrived) return void (await holdPrices(c.link.unitId));
  } else if (rates.length > 0 && (await holdPrices(c.link.unitId))) return;
  if (rates.length > 0) await sendRates(c, rates, transport, totals);
}

/** While free dates of the villa have not arrived, its due prices wait as long as they do. True = they wait. */
async function holdPrices(unitId: string): Promise<boolean> {
  const held = rowsOf(
    await requireDb().execute(sql`
      with dates as (
        select min(next_attempt_at) as next from channel_outbox
         where unit_id = ${unitId} and kind = 'availability'
           and (status = 'pending' or (status = 'needs_person' and last_error_code is distinct from 'refused')))
      update channel_outbox o
         set next_attempt_at = greatest(now() + interval '10 seconds', least(dates.next, now() + interval '5 minutes'))
        from dates
       where dates.next is not null and o.unit_id = ${unitId} and o.kind in ('rates', 'restrictions')
         and o.status = 'pending' and o.next_attempt_at <= now()
      returning o.id`),
  );
  return held.length > 0;
}

async function sendRates(
  c: Claimed,
  rows: ChannelOutboxRow[],
  transport: ReturnType<TransportFor> | null,
  totals: DispatchTotals,
): Promise<void> {
  const db = requireDb();
  const connections = await db
    .select({ channel: channelConnections.channel, ratePlanId: channelConnections.externalRatePlanId, stopped: channelConnections.pricesStoppedAt })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.unitId, c.link.unitId),
        eq(channelConnections.transportAccountId, c.account.id),
        ne(channelConnections.status, "archived"),
        isNotNull(channelConnections.externalRatePlanId),
      ),
    );
  const selling = connections.filter((x) => !x.stopped);
  if (selling.length === 0) {
    await finish(rows, { status: "dropped", lastError: connections.length > 0 ? "Prices are stopped for every channel of this villa." : "This villa has no channel to price yet." });
    return;
  }
  const ranges: RateRange[] = [];
  let noPrice: "no_rules" | "currency" | null = null;
  // Rows for one channel and rows for all of them can cover different nights.
  for (const conn of selling) {
    const nights = nightsOf(rows.filter((r) => !r.channel || r.channel === conn.channel));
    for (const r of nights) {
      const channel = conn.channel as SalesChannel;
      const d = await desiredRates(
        { unit: c.link, currency: c.link.currency, channels: [channel] },
        r,
      );
      if (!d.ok) noPrice = d.reason;
      ranges.push(...rateRanges(conn.ratePlanId!, d.byChannel.get(channel)!));
    }
  }
  const result = transport ? await transport.pushRates({ propertyId: c.link.externalPropertyId, roomTypeId: c.link.externalRoomTypeId }, ranges) : null;
  await settle(c, rows, result, { ranges: ranges.length, channels: selling.map((x) => x.channel), noPrice }, totals);

  if (noPrice) {
    await raiseAlert({
      organizationId: c.link.organizationId,
      villaId: c.link.villaId,
      salesTypeId: c.link.salesTypeId,
      kind: "no_prices",
      key: c.link.unitId,
      title: "A villa has no prices for its channels",
      detail:
        noPrice === "currency"
          ? `Prices are set in another currency than the channel listing (${c.link.currency}). Its nights stay closed until they match.`
          : "Set prices for the villa. Until then its nights stay closed on the channels.",
    });
  } else {
    await resolveAlert(c.link.organizationId, "no_prices", c.link.unitId);
  }
}

/** Write down what became of the rows. False = did not arrive, try later. */
async function settle(
  c: Claimed,
  rows: ChannelOutboxRow[],
  result: SendResult | null,
  summary: Record<string, unknown>,
  totals: DispatchTotals,
): Promise<boolean> {
  const db = requireDb();
  const batchId = randomUUID();
  if (!result) {
    await finish(rows, { status: "observed", result: summary, batchId });
    totals.observed += rows.length;
    return true;
  }
  if (result.ok) {
    const refused = rows.filter((r) => result.rejected.some((x) => touches(x, r)));
    const accepted = rows.filter((r) => !refused.includes(r));
    const taskId = result.taskIds.join(",") || null;
    await finish(accepted, { status: "sent", externalTaskId: taskId, result: summary, batchId, lastError: null, lastErrorCode: null });
    totals.sent += accepted.length;
    await db.update(channelVillaLinks).set({ lastSentAt: new Date() }).where(eq(channelVillaLinks.id, c.link.id));
    if (refused.length > 0) {
      const reason = [...new Set(result.rejected.map((r) => r.reason))].join("; ").slice(0, 500);
      await finish(refused, { status: "needs_person", externalTaskId: taskId, result: summary, batchId, lastError: reason, lastErrorCode: "refused", nextAttemptAt: NEVER });
      totals.needsPerson += refused.length;
      await alertRejected(c, rows[0].kind, reason);
    } else {
      await clearOlder(c, rows);
    }
    return true;
  }

  if (result.kind === "unauthorized") {
    await db
      .update(channelTransportAccounts)
      .set({ status: "error", lastError: "The key was not accepted.", updatedAt: new Date() })
      .where(eq(channelTransportAccounts.id, c.account.id));
  }
  // Being asked to wait is not a failure; it does not use up an attempt.
  const waiting = result.retryAfterMs !== undefined;
  for (const r of rows) {
    const attempts = r.attempts + (waiting ? 0 : 1);
    const giveUp = result.kind === "rejected" || attempts >= MAX_ATTEMPTS;
    await db
      .update(channelOutbox)
      .set({
        attempts,
        status: giveUp ? "needs_person" : "pending",
        finishedAt: giveUp ? new Date() : null,
        nextAttemptAt: result.kind === "rejected" ? NEVER : new Date(Date.now() + (result.retryAfterMs ?? retryDelayMs(attempts))),
        lastError: result.message,
        lastErrorCode: result.code,
        batchId,
        result: summary,
      })
      .where(eq(channelOutbox.id, r.id));
    if (giveUp) totals.needsPerson++;
    else totals.failed++;
  }
  if (rows.some((r) => result.kind === "rejected" || r.attempts + 1 >= MAX_ATTEMPTS) && !waiting) {
    await alertRejected(c, rows[0].kind, result.message);
  }
  return false;
}

const touches = (x: RejectedItem, r: ChannelOutboxRow): boolean =>
  !x.from || !x.to || !r.dateFrom || !r.dateTo || overlaps({ from: x.from, to: x.to }, { from: r.dateFrom, to: r.dateTo });

async function finish(
  rows: ChannelOutboxRow[],
  set: Partial<typeof channelOutbox.$inferInsert> & { status: ChannelOutboxRow["status"] },
): Promise<void> {
  if (rows.length === 0) return;
  await requireDb()
    .update(channelOutbox)
    .set({ ...set, finishedAt: new Date() })
    .where(inArray(channelOutbox.id, rows.map((r) => r.id)));
}

/** The same nights went through now, so what waited for a person is settled. */
async function clearOlder(c: Claimed, rows: ChannelOutboxRow[]): Promise<void> {
  const db = requireDb();
  const kinds = rows[0].kind === "availability" ? (["availability"] as const) : (["rates", "restrictions"] as const);
  const waiting = await db
    .select()
    .from(channelOutbox)
    .where(and(eq(channelOutbox.unitId, c.link.unitId), eq(channelOutbox.status, "needs_person"), inArray(channelOutbox.kind, [...kinds])));
  const everyChannel = nightsOf(rows.filter((r) => !r.channel));
  const settled = waiting.filter((r) => {
    const sent = r.channel ? nightsOf(rows.filter((x) => !x.channel || x.channel === r.channel)) : everyChannel;
    return nightsOf([r]).every((n) => covers(sent, n));
  });
  await finish(settled, { status: "sent", lastError: null, lastErrorCode: null });
  if (settled.length === waiting.length) await resolveAlert(c.link.organizationId, "rejected", `${c.link.unitId}:${kinds[0]}`);
}

async function alertRejected(c: Claimed, kind: string, reason: string): Promise<void> {
  const what = kind === "availability" ? "availability" : "rates";
  await raiseAlert({
    organizationId: c.link.organizationId,
    villaId: c.link.villaId,
    salesTypeId: c.link.salesTypeId,
    kind: "rejected",
    key: `${c.link.unitId}:${what}`,
    title: what === "availability" ? "The platforms did not take the free dates of a villa" : "The platforms did not take the prices of a villa",
    detail: reason,
  });
}

async function postpone(unitId: string, code: string, message: string): Promise<void> {
  await requireDb().execute(sql`
    update channel_outbox
       set attempts = attempts + 1, last_error = ${message}, last_error_code = ${code},
           next_attempt_at = now() + make_interval(secs => least(3600, 30 * power(2, attempts))),
           status = case when attempts + 1 >= ${MAX_ATTEMPTS} then 'needs_person' else 'pending' end,
           finished_at = case when attempts + 1 >= ${MAX_ATTEMPTS} then now() end
     where unit_id = ${unitId} and status = 'pending' and next_attempt_at <= now() and kind in ('availability', 'rates', 'restrictions')`);
}

/** Everything of a villa or a type again: after going live, after a stop, or because a person asked. */
export async function enqueueEverything(
  input: { unit: SalesUnit; reason: string; channel?: string; ranges?: NightRange[]; kinds?: Array<"availability" | "rates"> },
): Promise<void> {
  const rows = (input.kinds ?? ["availability", "rates"]).flatMap((kind) =>
    (input.ranges ?? [window()]).map((r) => ({
      organizationId: input.unit.organizationId,
      villaId: input.unit.villaId,
      salesTypeId: input.unit.salesTypeId,
      kind,
      channel: kind === "rates" ? (input.channel ?? null) : null,
      dateFrom: r.from,
      dateTo: r.to,
      mergeKey: `${input.unit.salesTypeId ?? input.unit.villaId}:${kind}:${(kind === "rates" && input.channel) || "*"}`,
      reason: input.reason,
    })),
  );
  if (rows.length > 0) await requireDb().insert(channelOutbox).values(rows);
}
