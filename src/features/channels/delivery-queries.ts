import "server-only";

import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getWorkTools } from "@/features/workspace/tools";
import { requireOrgId } from "@/features/auth/require-org";
import { channelConnections } from "@/lib/db/schema/channel-manager";
import { channelAlerts, channelVillaLinks } from "@/lib/db/schema/channel-delivery";
import { projects, villas } from "@/lib/db/schema/projects";
import { villaSalesTypes } from "@/lib/db/schema/sales-types";
import { activeSalesTypes, typeMembers } from "@/features/sales-types/calendar";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { openTransport, type TransportFor } from "@/lib/channel-manager/delivery/accounts";
import { desiredAvailability, desiredRates } from "@/lib/channel-manager/delivery/desired";
import { accountOf, channelName, goLiveProblems, leftoverNights, type LeftoverNights, SALES_CHANNELS } from "@/lib/channel-manager/delivery/setup";
import type { SalesChannel } from "@/lib/channel-manager/delivery/transport";

/**
 * Live channels, read side. Everything is the caller's company only. The name of
 * the delivery service is never part of an answer, except in `getAccountSettings`,
 * which only the administrator's settings page uses.
 */

const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string).toISOString());

export interface AccountSettings {
  connected: boolean;
  provider: string | null;
  environment: "staging" | "production" | null;
  status: string | null;
  lastError: string | null;
  lastFeedAt: string | null;
  instantSignals: boolean;
}

/** Administrators only. */
export async function getAccountSettings(): Promise<AccountSettings> {
  const a = await accountOf(await requireOrgId());
  return {
    connected: !!a,
    provider: a ? "Channex" : null,
    environment: a?.environment ?? null,
    status: a?.status ?? null,
    lastError: a?.lastError ?? null,
    lastFeedAt: iso(a?.lastFeedAt),
    instantSignals: !!a?.externalWebhookId,
  };
}

export type VillaSendState = "not_prepared" | "observing" | "live" | "stopped";

export interface VillaChannelRow {
  connectionId: string;
  channel: SalesChannel;
  name: string;
  /** choose: no listing yet. ready: chosen, waits for going live. live. error. */
  state: "choose" | "ready" | "live" | "error";
  listingTitle: string | null;
  pricesStopped: boolean;
}

/** Changes of the last 24 hours that went out, and what is still open. */
export interface SendCounts {
  sent: number;
  waiting: number;
  needsPerson: number;
}

/** A villa, or a type of identical villas: the platforms see either as one listing. */
export interface VillaStatusRow {
  /** The villa's id, or the type's. */
  villaId: string;
  /** For a type: the villas it sells. Null: this is one villa. */
  typeVillaIds: string[] | null;
  /** The villa whose text, photos and prices are used. */
  leadVillaId: string;
  name: string;
  project: string;
  state: VillaSendState;
  channels: VillaChannelRow[];
  sent24h: number;
  waiting: number;
  needsPerson: number;
  /** Free dates are one list for all platforms of the villa; prices are apart. */
  dates: SendCounts;
  prices: SendCounts;
  /** Changes worked out in observation in the last 24 hours, not sent. */
  observed24h: number;
  /** Plain words, newest first. */
  problems: string[];
  lastSentAt: string | null;
  lastCheckedAt: string | null;
  /** Nights that differed at the last daily check. */
  lastDriftCount: number | null;
  /** Nights a switched-off calendar link still keeps closed. */
  leftovers: LeftoverNights[];
}

export interface OpenAlert {
  id: string;
  kind: string;
  title: string;
  detail: string | null;
  villaId: string | null;
  villaName: string | null;
  channelName: string | null;
  openedAt: string;
}

export interface DeliveryStatus {
  /** False = the company has not started with live channels; show how to start. */
  connected: boolean;
  working: boolean;
  isTest: boolean;
  companyStopped: boolean;
  lastBookingsReadAt: string | null;
  villas: VillaStatusRow[];
  alerts: OpenAlert[];
  /** Last 24 hours. Null when nothing was sent. */
  speed: { withinMinutePct: number; medianSeconds: number; sent: number; failedPct: number } | null;
  queue: number;
}

export async function getDeliveryStatus(): Promise<DeliveryStatus> {
  const empty: DeliveryStatus = { connected: false, working: false, isTest: false, companyStopped: false, lastBookingsReadAt: null, villas: [], alerts: [], speed: null, queue: 0 };
  const db = getDb();
  if (!db) return empty;
  const organizationId = await requireOrgId();
  const account = await accountOf(organizationId);
  if (!account) return empty;

  const leftovers = await leftoverNights(organizationId);
  const types = await activeSalesTypes(db, organizationId);
  const [villaRows, members, typeProjects, typeLinks, connRows, counts, problems, alerts, speedRows] = await Promise.all([
    db
      .select({ villaId: villas.id, name: villas.name, unitCode: villas.unitCode, project: projects.name, link: channelVillaLinks })
      .from(villas)
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .leftJoin(channelVillaLinks, eq(channelVillaLinks.villaId, villas.id))
      .where(and(eq(projects.organizationId, organizationId), sql`${villas.status} <> 'archived'`))
      .orderBy(asc(projects.name), asc(villas.unitCode)),
    typeMembers(db, types),
    db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.organizationId, organizationId)),
    db.select().from(channelVillaLinks).where(and(eq(channelVillaLinks.organizationId, organizationId), isNotNull(channelVillaLinks.salesTypeId))),
    db
      .select()
      .from(channelConnections)
      .where(and(eq(channelConnections.organizationId, organizationId), eq(channelConnections.transportAccountId, account.id)))
      .orderBy(asc(channelConnections.channel)),
    db.execute(sql`
      select unit_id, kind = 'availability' as is_dates,
             count(*) filter (where status = 'observed' and finished_at > now() - interval '24 hours') as observed,
             count(*) filter (where status = 'sent' and finished_at > now() - interval '24 hours') as sent,
             count(*) filter (where status = 'pending') as waiting,
             count(*) filter (where status = 'needs_person') as needs
        from channel_outbox where organization_id = ${organizationId} group by 1, 2`),
    db.execute(sql`
      select distinct on (unit_id, kind, last_error) unit_id, kind, last_error, created_at
        from channel_outbox
       where organization_id = ${organizationId} and status in ('needs_person', 'pending') and last_error is not null
       order by unit_id, kind, last_error, created_at desc limit 500`),
    db
      .select({ a: channelAlerts, villaName: villas.name, unitCode: villas.unitCode, typeName: villaSalesTypes.name })
      .from(channelAlerts)
      .leftJoin(villas, eq(villas.id, channelAlerts.villaId))
      .leftJoin(villaSalesTypes, eq(villaSalesTypes.id, channelAlerts.salesTypeId))
      .where(and(eq(channelAlerts.organizationId, organizationId), isNull(channelAlerts.resolvedAt)))
      .orderBy(desc(channelAlerts.openedAt))
      .limit(100),
    db.execute(sql`
      select count(*) filter (where status = 'sent') as sent,
             count(*) filter (where status = 'needs_person') as failed,
             count(*) filter (where status = 'sent' and finished_at - created_at <= interval '60 seconds') as fast,
             percentile_cont(0.5) within group (order by extract(epoch from finished_at - created_at)) filter (where status = 'sent') as median
        from channel_outbox
       where organization_id = ${organizationId} and created_at > now() - interval '24 hours'`),
  ]);
  const byVilla = new Map<string, { dates: SendCounts; prices: SendCounts; observed: number }>();
  const none = (): SendCounts => ({ sent: 0, waiting: 0, needsPerson: 0 });
  for (const r of rowsOf<{ unit_id: string; is_dates: boolean; observed: string; sent: string; waiting: string; needs: string }>(counts)) {
    const v = byVilla.get(r.unit_id) ?? { dates: none(), prices: none(), observed: 0 };
    v[r.is_dates ? "dates" : "prices"] = { sent: Number(r.sent), waiting: Number(r.waiting), needsPerson: Number(r.needs) };
    v.observed += Number(r.observed);
    byVilla.set(r.unit_id, v);
  }
  const reasons = new Map<string, string[]>();
  for (const p of rowsOf<{ unit_id: string; kind: string; last_error: string }>(problems)) {
    const line = `${p.kind === "availability" ? "Free dates" : "Prices"}: ${p.last_error}`;
    reasons.set(p.unit_id, [...new Set([...(reasons.get(p.unit_id) ?? []), line])]);
  }
  const [s] = rowsOf<{ sent: string; failed: string; fast: string; median: string | null }>(speedRows);
  const sent = Number(s?.sent ?? 0);
  const failed = Number(s?.failed ?? 0);

  const units = [
    ...types.map((t) => ({
      villaId: t.id,
      name: t.name,
      project: typeProjects.find((p) => p.id === t.projectId)?.name ?? "",
      leadVillaId: t.leadVillaId,
      link: typeLinks.find((l) => l.salesTypeId === t.id) ?? null,
      typeVillaIds: [...new Set(members.filter((m) => m.salesTypeId === t.id).map((m) => m.villaId))],
    })),
    ...villaRows.map((v) => ({ villaId: v.villaId, name: v.name ?? v.unitCode, project: v.project, link: v.link, typeVillaIds: null, leadVillaId: v.villaId })),
  ];

  return {
    connected: true,
    working: account.status === "active",
    isTest: account.environment === "staging",
    companyStopped: account.sendingStoppedAt !== null,
    lastBookingsReadAt: iso(account.lastFeedAt),
    queue: [...byVilla.values()].reduce((n, r) => n + r.dates.waiting + r.prices.waiting, 0),
    speed: sent > 0 ? { withinMinutePct: Math.round((Number(s.fast) / sent) * 100), medianSeconds: Math.round(Number(s.median ?? 0)), sent, failedPct: Math.round((failed / (sent + failed)) * 100) } : null,
    alerts: alerts.map(({ a, villaName, unitCode, typeName }) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      detail: a.detail,
      villaId: a.villaId ?? a.salesTypeId,
      villaName: a.villaId ? (villaName ?? unitCode) : typeName,
      channelName: a.channel ? channelName(a.channel) : null,
      openedAt: a.openedAt.toISOString(),
    })),
    villas: units.map((v) => {
      const c = byVilla.get(v.villaId);
      return {
        villaId: v.villaId,
        typeVillaIds: v.typeVillaIds,
        leadVillaId: v.leadVillaId,
        name: v.name,
        project: v.project,
        state: !v.link ? "not_prepared" : v.link.sendingStoppedAt ? "stopped" : v.link.mode === "live" ? "live" : "observing",
        channels: connRows
          .filter((x) => (x.salesTypeId ?? x.villaId) === v.villaId && x.channel !== "direct")
          .map((x) => ({
            connectionId: x.id,
            channel: x.channel as SalesChannel,
            name: channelName(x.channel),
            state: x.status === "active" ? "live" : x.status === "error" ? "error" : x.platformListing ? "ready" : "choose",
            listingTitle: x.platformListing?.listing.title ?? null,
            pricesStopped: x.pricesStoppedAt !== null,
          })),
        dates: c?.dates ?? none(),
        prices: c?.prices ?? none(),
        observed24h: c?.observed ?? 0,
        sent24h: c ? c.dates.sent + c.prices.sent : 0,
        waiting: c ? c.dates.waiting + c.prices.waiting : 0,
        needsPerson: c ? c.dates.needsPerson + c.prices.needsPerson : 0,
        problems: (reasons.get(v.villaId) ?? []).slice(0, 3),
        lastSentAt: iso(v.link?.lastSentAt),
        lastCheckedAt: iso(v.link?.lastReconciledAt),
        lastDriftCount: v.link?.lastDriftCount ?? null,
        leftovers: leftovers.filter((b) => b.villaId === v.villaId),
      };
    }),
  };
}

export interface ConnectOptions {
  /** False: the company has no account for direct connections yet. */
  connected: boolean;
  platforms: Array<{ channel: SalesChannel; name: string; connect: "sign_in" | "property_id" }>;
}

/** What a person can connect a villa to, and how each platform is connected. */
export async function getConnectOptions(transportFor: TransportFor = openTransport): Promise<ConnectOptions> {
  const account = getDb() ? await accountOf(await requireOrgId()) : null;
  if (!account) return { connected: false, platforms: [] };
  const transport = transportFor(account);
  return {
    connected: true,
    platforms: SALES_CHANNELS.map((channel) => ({ channel, name: channelName(channel), connect: transport.capabilities(channel).connect })),
  };
}

export interface ConflictSide {
  code: string;
  guest: string;
  checkIn: string;
  checkOut: string;
  /** Where it was booked. Null: booked directly. */
  platform: string | null;
}

export interface ChannelConflict {
  id: string;
  villaName: string;
  /** Sold as a type of villas: none of them could take the whole stay. */
  isType: boolean;
  platform: string;
  /** The booking's number at the platform. */
  number: string;
  guest: string;
  checkIn: string;
  checkOut: string;
  /** Set when the platform changed a booking we already hold: that one, as it stands here. */
  own: ConflictSide | null;
  /** Our booking that has the nights. Null: a block, hold or owner stay has them. */
  against: ConflictSide | null;
}

/** Platform bookings that are not in the calendar because the nights are taken. */
export async function listChannelConflicts(): Promise<ChannelConflict[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const side = (alias: string) => {
    const a = sql.raw(alias);
    return sql`(select json_build_object('code', b.booking_code, 'guest', coalesce(nullif(g.full_name, ''), 'Guest with no name'), 'checkIn', b.check_in::text, 'checkOut', b.check_out::text, 'platform', c.name)
        from bookings b
        left join guests g on g.id = b.guest_id
        left join booking_channels c on c.id = b.channel_id and c.type <> 'direct'
       where b.id = ${a} and b.organization_id = ${organizationId})`;
  };
  const rows = rowsOf<{
    id: string;
    villa: string;
    is_type: boolean;
    channel: string;
    number: string;
    first: string | null;
    last: string | null;
    check_in: string;
    check_out: string;
    own: ConflictSide | null;
    against: ConflictSide | null;
  }>(
    await db.execute(sql`
      select r.id, coalesce(t.name, v.name, v.unit_code) as villa, cc.sales_type_id is not null as is_type, cc.channel, r.external_reservation_id as number,
             r.guest_first_name as first, r.guest_last_name as last, r.check_in::text as check_in, r.check_out::text as check_out,
             ${side("r.internal_booking_id")} as own, ${side("r.conflict_with_booking_id")} as against
        from channel_reservations r
        join channel_connections cc on cc.id = r.channel_connection_id
        left join villas v on v.id = cc.villa_id
        left join villa_sales_types t on t.id = cc.sales_type_id
       where r.organization_id = ${organizationId} and r.conflict_pending
       order by r.check_in limit 100`),
  );
  return rows.map((r) => ({
    id: r.id,
    villaName: r.villa,
    isType: r.is_type,
    platform: channelName(r.channel),
    number: r.number,
    guest: [r.first, r.last].filter(Boolean).join(" ") || "Guest",
    checkIn: r.check_in,
    checkOut: r.check_out,
    own: r.own,
    against: r.against,
  }));
}

export interface GoLivePreview {
  /** Empty = the villa may go live. */
  problems: string[];
  currency: string;
  channels: Array<{
    connectionId: string;
    channel: SalesChannel;
    name: string;
    listingTitle: string | null;
    /** From the platform itself. Null: this platform does not tell, look there. */
    now: { priceMinor: string | null; currency: string | null; minStay: number | null } | null;
    /** Nights closed there today, from the calendar link. Null: no calendar link, so unknown. */
    closedNow: string[] | null;
  }>;
  nights: Array<{
    date: string;
    free: boolean;
    /** Of a type: how many villas are for sale. */
    units: number;
    /** Keyed by channel. Minor units as text. */
    after: Record<string, { priceMinor: string | null; minStay: number; closed: boolean }>;
  }>;
}

/** "On the platform now" beside "after switching on". Reads only. */
export async function getGoLivePreview(unitId: string, opts: { nights?: number; transportFor?: TransportFor } = {}): Promise<GoLivePreview | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  const [link] = await db
    .select()
    .from(channelVillaLinks)
    .where(and(eq(channelVillaLinks.unitId, unitId), eq(channelVillaLinks.organizationId, organizationId)));
  const account = await accountOf(organizationId);
  if (!link || !account) return null;
  const range = { from: baliDate(), to: addDaysIso(baliDate(), Math.min(180, opts.nights ?? 60)) };
  const conns = (
    await db
      .select()
      .from(channelConnections)
      .where(and(eq(channelConnections.unitId, unitId), eq(channelConnections.organizationId, organizationId), eq(channelConnections.transportAccountId, account.id)))
      .orderBy(asc(channelConnections.channel))
  ).filter((c) => c.channel !== "direct");
  const channels = conns.map((c) => c.channel as SalesChannel);
  const [free, rates, imported, problems] = await Promise.all([
    desiredAvailability(db, link, range),
    desiredRates({ unit: link, currency: link.currency, channels }, range),
    db.execute(sql`
      select case c.key when 'booking' then 'booking_com' else c.key end as channel, e.check_in::text as from, e.check_out::text as to
        from channel_calendar_feeds f
        join booking_channels c on c.id = f.booking_channel_id
        left join channel_calendar_events e on e.feed_id = f.id and e.status = 'active' and e.check_out > ${range.from}
       where f.villa_id = ${unitId} and f.organization_id = ${organizationId} and f.status = 'active'`),
    goLiveProblems({ organizationId, userId: null }, unitId),
  ]);
  const events = rowsOf<{ channel: string; from: string | null; to: string | null }>(imported);
  const transport = (opts.transportFor ?? openTransport)(account);
  return {
    problems,
    currency: link.currency,
    channels: await Promise.all(
      conns.map(async (c) => {
        const mine = events.filter((e) => e.channel === c.channel);
        const listingId = c.platformListing?.listing.id;
        const now =
          c.externalChannelId && listingId
            ? await transport.currentTerms(c.channel as SalesChannel, c.externalChannelId, listingId).catch(() => null)
            : null;
        return {
          connectionId: c.id,
          channel: c.channel as SalesChannel,
          name: channelName(c.channel),
          listingTitle: c.platformListing?.listing.title ?? null,
          now: now && { ...now, priceMinor: now.priceMinor?.toString() ?? null },
          closedNow: mine.length === 0 ? null : free.map((n) => n.date).filter((d) => mine.some((e) => e.from && e.to && e.from <= d && d < e.to)),
        };
      }),
    ),
    nights: free.map((n, i) => ({
      date: n.date,
      free: n.units > 0,
      units: n.units,
      after: Object.fromEntries(
        channels.map((ch) => {
          const r = rates.byChannel.get(ch)![i];
          return [ch, { priceMinor: r.priceMinor?.toString() ?? null, minStay: r.minStay, closed: r.closed }];
        }),
      ),
    })),
  };
}

/** Null = the company has not switched the guest inbox on, or the villa is not connected. */
export async function getVillaMessages(unitId: string): Promise<{ on: boolean } | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  if (!(await getWorkTools(organizationId)).guestInbox) return null;
  const [link] = await db
    .select({ at: channelVillaLinks.messagesEnabledAt })
    .from(channelVillaLinks)
    .where(and(eq(channelVillaLinks.unitId, unitId), eq(channelVillaLinks.organizationId, organizationId)));
  return link ? { on: link.at !== null } : null;
}
