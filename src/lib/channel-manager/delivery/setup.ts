import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { channelConnections, type PlatformListingChoice } from "@/lib/db/schema/channel-manager";
import {
  channelOutbox,
  channelTransportAccounts,
  channelVillaLinks,
  villaListingProfiles,
  type ChannelTransportAccount,
  type ChannelVillaLink,
} from "@/lib/db/schema/channel-delivery";
import { projects, villas } from "@/lib/db/schema/projects";
import { logger } from "@/lib/observability/logger";
import { recordAuditEvent } from "@/features/audit/services";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { getApplicablePricingRuleSet } from "@/features/dynamic-pricing/services";
import { villaLaunchReadiness } from "@/features/villas/launch-readiness";
import { channelCredentialsSecret } from "../credentials";
import { openTransport, sealSecret, type TransportFor } from "./accounts";
import { ChannexTransport, errorMessage } from "./channex";
import { availabilityRanges, desiredAvailability, desiredRates, HORIZON_NIGHTS, rateRanges } from "./desired";
import { enqueueEverything, leaseVilla, releaseVilla } from "./dispatcher";
import { reopenUnmapped } from "./intake";
import { safeErrorText, TransportError, type ChannelTransport, type ListingRef, type PlatformListing, type SalesChannel } from "./transport";

/**
 * Connecting a villa and switching it on, off and on again.
 *
 * Until a villa goes live nothing reaches a platform. Its dates and prices may
 * already sit at the delivery service, but the platform is linked and activated only
 * by `goLive`, because activating overwrites the platform's calendar at once.
 *
 * Every function takes the company from the caller, who has checked the permission.
 */

export interface Actor {
  organizationId: string;
  userId: string | null;
}
export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
export const SALES_CHANNELS: SalesChannel[] = ["airbnb", "booking_com", "agoda", "expedia", "trip_com", "vrbo", "hotels_com"];
export const isSalesChannel = (v: string): v is SalesChannel => (SALES_CHANNELS as string[]).includes(v);

const audit = (a: Actor, action: string, entityType: string, entityId: string, after: Record<string, unknown> = {}) =>
  recordAuditEvent({ organizationId: a.organizationId, actorUserId: a.userId, action, entityType, entityId, after });

export async function accountOf(organizationId: string): Promise<ChannelTransportAccount | null> {
  const [row] = await requireDb()
    .select()
    .from(channelTransportAccounts)
    .where(eq(channelTransportAccounts.organizationId, organizationId));
  return row ?? null;
}

// ---------------------------------------------------------------------------
// The company's account
// ---------------------------------------------------------------------------

export async function saveAccount(
  actor: Actor,
  input: { apiKey: string; environment: "staging" | "production"; publicUrl: string | null },
  makeTransport: (o: { apiKey: string; environment: "staging" | "production" }) => ChannelTransport = (o) => new ChannexTransport(o),
): Promise<Result<{ warning?: string }>> {
  const db = requireDb();
  const before = await accountOf(actor.organizationId);
  if (before && before.environment !== input.environment) {
    const linked = await db.select({ id: channelVillaLinks.id }).from(channelVillaLinks).where(eq(channelVillaLinks.accountId, before.id)).limit(1);
    if (linked.length > 0) return fail("Villas are linked in the other environment. A test account cannot be turned into a real one.");
  }
  const transport = makeTransport({ apiKey: input.apiKey, environment: input.environment });
  const check = await transport.checkConnection();
  if (!check.ok) return fail(check.message);

  const keyFingerprint = createHmac("sha256", channelCredentialsSecret()).update(`channel-key:${input.apiKey}`).digest("hex");
  // Two companies on one key would read each other's bookings.
  const [other] = await db
    .select({ id: channelTransportAccounts.id })
    .from(channelTransportAccounts)
    .where(and(eq(channelTransportAccounts.keyFingerprint, keyFingerprint), ne(channelTransportAccounts.organizationId, actor.organizationId)));
  if (other) return fail("This key is already used by another company. Every company needs its own.");

  const secret = randomBytes(32).toString("base64url");
  const values = {
    provider: "channex" as const,
    environment: input.environment,
    credentials: sealSecret(JSON.stringify({ apiKey: input.apiKey })),
    externalGroupId: check.groupId,
    keyFingerprint,
    status: "active" as const,
    lastError: null,
    lastCheckedAt: new Date(),
    updatedAt: new Date(),
  };
  const [account] = await db
    .insert(channelTransportAccounts)
    .values({ ...values, organizationId: actor.organizationId, createdBy: actor.userId })
    .onConflictDoUpdate({ target: channelTransportAccounts.organizationId, set: values })
    .returning();
  await audit(actor, "channels.account.save", "channel_transport_account", account.id, { environment: input.environment, replaced: !!before });

  if (account.externalWebhookId || !input.publicUrl?.startsWith("https://")) return { ok: true };
  try {
    const externalWebhookId = await transport.registerWebhook({ url: `${input.publicUrl}/api/webhooks/channel-delivery/${account.id}`, secret });
    await db
      .update(channelTransportAccounts)
      .set({ externalWebhookId, webhookSecret: sealSecret(secret) })
      .where(eq(channelTransportAccounts.id, account.id));
    return { ok: true };
  } catch (err) {
    // Signals only make bookings arrive sooner; the regular check finds them anyway.
    return { ok: true, warning: `Connected. Instant signals could not be set up, so bookings are read every 15 minutes. ${errorMessage(err)}` };
  }
}

// ---------------------------------------------------------------------------
// A villa and its channels
// ---------------------------------------------------------------------------

async function villaOf(actor: Actor, villaId: string) {
  const [row] = await requireDb()
    .select({ id: villas.id, name: villas.name, unitCode: villas.unitCode, bedrooms: villas.bedrooms, project: projects.name, location: projects.location })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(villas.id, villaId), eq(projects.organizationId, actor.organizationId)));
  return row ?? null;
}

async function linkOf(actor: Actor, villaId: string): Promise<{ link: ChannelVillaLink; account: ChannelTransportAccount } | null> {
  const [row] = await requireDb()
    .select({ link: channelVillaLinks, account: channelTransportAccounts })
    .from(channelVillaLinks)
    .innerJoin(channelTransportAccounts, eq(channelTransportAccounts.id, channelVillaLinks.accountId))
    .where(and(eq(channelVillaLinks.villaId, villaId), eq(channelVillaLinks.organizationId, actor.organizationId)));
  return row ?? null;
}

const listingOf = (l: ChannelVillaLink): ListingRef => ({ propertyId: l.externalPropertyId, roomTypeId: l.externalRoomTypeId });

/** Make the villa known to the delivery service. It starts in observation. */
export async function linkVilla(actor: Actor, villaId: string, transportFor: TransportFor = openTransport): Promise<Result> {
  const db = requireDb();
  const villa = await villaOf(actor, villaId);
  if (!villa) return fail("Villa not found.");
  if (await linkOf(actor, villaId)) return { ok: true };
  const account = await accountOf(actor.organizationId);
  if (!account) return fail("Your company has no channel connection yet. An administrator adds it in Channels, Connection settings.");
  const prices = await getApplicablePricingRuleSet(villaId, actor.organizationId);
  if (!prices || prices.baseRateMinor <= 0n) return fail("Set a price for this villa first. Without one its nights cannot be sold on any channel.");
  const [card] = await db.select().from(villaListingProfiles).where(eq(villaListingProfiles.villaId, villaId));
  try {
    const ref = await transportFor(account).createListing({
      title: card?.title || [villa.project, villa.name ?? villa.unitCode].join(" "),
      currency: prices.currency,
      timezone: "Asia/Makassar",
      country: "ID",
      city: villa.location,
      maxGuests: card?.maxGuests ?? Math.max(2, (villa.bedrooms ?? 1) * 2),
    });
    await db.insert(channelVillaLinks).values({
      organizationId: actor.organizationId,
      villaId,
      accountId: account.id,
      externalPropertyId: ref.propertyId,
      externalRoomTypeId: ref.roomTypeId,
      currency: prices.currency,
    });
    await reopenUnmapped(account.id, ref.propertyId);
    await enqueueEverything({ organizationId: actor.organizationId, villaId, reason: "linked" });
    await audit(actor, "channels.villa.link", "villa", villaId, { mode: "observe" });
    return { ok: true };
  } catch (err) {
    return fail(errorMessage(err));
  }
}

/** The villa's place on one channel, with its own price list there. */
async function ensureConnection(actor: Actor, villaId: string, channel: SalesChannel, transport: ChannelTransport, link: ChannelVillaLink) {
  const db = requireDb();
  const [own] = await db
    .select({ credentials: channelConnections.credentials, status: channelConnections.status, account: channelConnections.transportAccountId })
    .from(channelConnections)
    .where(and(eq(channelConnections.organizationId, actor.organizationId), eq(channelConnections.villaId, villaId), eq(channelConnections.channel, channel)));
  if (own && !own.account && own.status !== "archived" && (own.credentials || own.status === "active")) {
    throw new TransportError("connected_otherwise", `${channelName(channel)} already works for this villa through another connection. Archive that one first.`, "rejected");
  }
  const [conn] = await db
    .insert(channelConnections)
    .values({
      organizationId: actor.organizationId,
      villaId,
      channel,
      externalPropertyId: link.externalPropertyId,
      transportAccountId: link.accountId,
      status: "connecting",
      connectedBy: actor.userId,
    })
    .onConflictDoUpdate({
      target: [channelConnections.organizationId, channelConnections.villaId, channelConnections.channel],
      set: {
        transportAccountId: link.accountId,
        externalPropertyId: link.externalPropertyId,
        status: sql`case when ${channelConnections.status} = 'archived' then 'connecting' else ${channelConnections.status} end`,
        archivedAt: null,
        updatedAt: new Date(),
      },
    })
    .returning();
  if (conn.externalRatePlanId) return conn;
  const prices = (await getApplicablePricingRuleSet(villaId, actor.organizationId))!;
  const [card] = await db.select().from(villaListingProfiles).where(eq(villaListingProfiles.villaId, villaId));
  const villa = (await villaOf(actor, villaId))!;
  const externalRatePlanId = await transport.createRatePlan({
    listing: listingOf(link),
    title: channelName(channel),
    currency: link.currency,
    maxGuests: card?.maxGuests ?? Math.max(2, (villa.bedrooms ?? 1) * 2),
    priceMinor: prices.baseRateMinor,
  });
  await db.update(channelConnections).set({ externalRatePlanId }).where(eq(channelConnections.id, conn.id));
  await enqueueEverything({ organizationId: actor.organizationId, villaId, channel, reason: "channel_added", kinds: ["rates"] });
  return { ...conn, externalRatePlanId };
}

export function channelName(c: string): string {
  const names: Record<string, string> = { airbnb: "Airbnb", booking_com: "Booking.com", agoda: "Agoda", expedia: "Expedia", trip_com: "Trip.com", vrbo: "Vrbo", hotels_com: "Hotels.com", direct: "Other" };
  return names[c] ?? c;
}

const signState = (connectionId: string, expires: number) =>
  createHmac("sha256", channelCredentialsSecret()).update(`channel-sign-in:${connectionId}:${expires}`).digest("base64url");

/**
 * Start connecting. Platforms with sign-in answer with the address of their page;
 * for the others the property number is checked and its rooms come back.
 */
export async function startConnection(
  actor: Actor,
  input: { villaId: string; channel: SalesChannel; platformPropertyId?: string; publicUrl: string },
  transportFor: TransportFor = openTransport,
): Promise<Result<{ connectionId: string; signInUrl?: string; listings?: PlatformListing[] }>> {
  const found = await linkOf(actor, input.villaId);
  if (!found) return fail("Prepare the villa first.");
  try {
    const transport = transportFor(found.account);
    const conn = await ensureConnection(actor, input.villaId, input.channel, transport, found.link);
    if (conn.status === "active") return fail(`${channelName(input.channel)} already works for this villa.`);
    if (transport.capabilities(input.channel).connect === "property_id") {
      if (!input.platformPropertyId?.trim()) return fail("Enter the property number from the platform.");
      const r = await transport.connectByPropertyId({
        channel: input.channel,
        listing: listingOf(found.link),
        platformPropertyId: input.platformPropertyId.trim(),
        title: channelName(input.channel),
      });
      return r.ok ? { ok: true, connectionId: conn.id, listings: r.listings } : fail(r.message);
    }
    // One sign-in serves all villas of the company that sit in the same platform account.
    const [signedIn] = await requireDb()
      .select({ id: channelConnections.externalChannelId })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.organizationId, actor.organizationId),
          eq(channelConnections.channel, input.channel),
          eq(channelConnections.transportAccountId, found.account.id),
          isNotNull(channelConnections.externalChannelId),
        ),
      )
      .limit(1);
    if (signedIn?.id) {
      await requireDb().update(channelConnections).set({ externalChannelId: signedIn.id }).where(eq(channelConnections.id, conn.id));
      return { ok: true, connectionId: conn.id, listings: await transport.listListings({ channel: input.channel, channelId: signedIn.id }) };
    }
    const expires = Date.now() + 2 * 3_600_000;
    const back = `${input.publicUrl}/dashboard/channels/connect/return`;
    const signInUrl = await transport.signInLink({
      channel: input.channel,
      listing: listingOf(found.link),
      returnUrl: back,
      failureUrl: back,
      state: `${conn.id}.${expires}.${signState(conn.id, expires)}`,
    });
    return { ok: true, connectionId: conn.id, signInUrl };
  } catch (err) {
    return fail(errorMessage(err));
  }
}

/** The person is back from the platform's sign-in page. */
export async function finishSignIn(
  actor: Actor,
  input: { state: string; channelId: string },
  transportFor: TransportFor = openTransport,
): Promise<Result<{ connectionId: string; villaId: string; villaName: string }>> {
  const [id, expires, signature] = input.state.split(".");
  const expected = signState(id ?? "", Number(expires));
  if (!signature || signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) || Number(expires) < Date.now()) {
    return fail("This sign-in has expired. Start again.");
  }
  const db = requireDb();
  const [conn] = await db
    .select()
    .from(channelConnections)
    .where(and(eq(channelConnections.id, id), eq(channelConnections.organizationId, actor.organizationId)));
  const found = conn && (await linkOf(actor, conn.villaId));
  if (!found) return fail("Connection not found.");
  try {
    // The id came through the browser: make sure our account really has it.
    await transportFor(found.account).connectionState(input.channelId);
  } catch (err) {
    return fail(errorMessage(err));
  }
  await db.update(channelConnections).set({ externalChannelId: input.channelId, updatedAt: new Date() }).where(eq(channelConnections.id, id));
  await audit(actor, "channels.connection.sign_in", "channel_connection", id, { channel: conn.channel });
  const villa = await villaOf(actor, conn.villaId);
  return { ok: true, connectionId: id, villaId: conn.villaId, villaName: villa?.name ?? villa?.unitCode ?? "the villa" };
}

export async function listPlatformListings(
  actor: Actor,
  connectionId: string,
  transportFor: TransportFor = openTransport,
): Promise<Result<{ listings: PlatformListing[] }>> {
  const conn = await connectionOf(actor, connectionId);
  const found = conn && (await linkOf(actor, conn.villaId));
  if (!conn || !found) return fail("Connection not found.");
  if (!conn.externalChannelId) return fail("Sign in at the platform first.");
  try {
    return { ok: true, listings: await transportFor(found.account).listListings({ channel: conn.channel as SalesChannel, channelId: conn.externalChannelId }) };
  } catch (err) {
    return fail(errorMessage(err));
  }
}

async function connectionOf(actor: Actor, connectionId: string) {
  const [conn] = await requireDb()
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, connectionId),
        eq(channelConnections.organizationId, actor.organizationId),
        isNotNull(channelConnections.transportAccountId),
      ),
    );
  return conn ?? null;
}

/**
 * Remember which platform listing this villa is. The platform is not told yet.
 * The listing is read again from the platform, not taken from the browser.
 */
export async function chooseListing(
  actor: Actor,
  input: { connectionId: string; listingId: string; rateId?: string; platformPropertyId?: string },
  transportFor: TransportFor = openTransport,
): Promise<Result> {
  const db = requireDb();
  const conn = await connectionOf(actor, input.connectionId);
  const found = conn && (await linkOf(actor, conn.villaId));
  if (!conn || !found) return fail("Connection not found.");
  if (conn.status === "active") return fail("This channel is already live. Its listing cannot be changed here.");
  const channel = conn.channel as SalesChannel;
  try {
    const transport = transportFor(found.account);
    let listings: PlatformListing[];
    if (transport.capabilities(channel).connect === "sign_in") {
      if (!conn.externalChannelId) return fail("Sign in at the platform first.");
      listings = await transport.listListings({ channel, channelId: conn.externalChannelId });
    } else {
      const r = await transport.connectByPropertyId({ channel, listing: listingOf(found.link), platformPropertyId: input.platformPropertyId ?? "", title: channelName(channel) });
      if (!r.ok) return fail(r.message);
      listings = r.listings;
    }
    const listing = listings.find((l) => l.id === input.listingId);
    if (!listing) return fail("The platform no longer shows this listing.");
    if (listing.rates.length > 0 && !listing.rates.some((r) => r.id === input.rateId)) return fail("Choose a rate.");
    const [taken] = await db
      .select({ villaId: channelConnections.villaId })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.organizationId, actor.organizationId),
          eq(channelConnections.channel, channel),
          sql`${channelConnections.id} <> ${conn.id}`,
          sql`${channelConnections.platformListing}->'listing'->>'id' = ${listing.id}`,
          sql`coalesce(${channelConnections.platformListing}->>'propertyNumber', '') = ${input.platformPropertyId ?? ""}`,
        ),
      )
      .limit(1);
    if (taken) return fail("This listing already belongs to another villa of yours.");
    const choice: PlatformListingChoice = { propertyNumber: input.platformPropertyId ?? "", listing, rateId: input.rateId ?? null };
    await db.update(channelConnections).set({ platformListing: choice, updatedAt: new Date() }).where(eq(channelConnections.id, conn.id));
    await audit(actor, "channels.connection.choose_listing", "channel_connection", conn.id, { channel, listing: listing.title });
    return { ok: true };
  } catch (err) {
    return fail(errorMessage(err));
  }
}

// ---------------------------------------------------------------------------
// Going live
// ---------------------------------------------------------------------------

/** What still keeps a villa from going live. Empty = it may. */
export async function goLiveProblems(actor: Actor, villaId: string): Promise<string[]> {
  const found = await linkOf(actor, villaId);
  if (!found) return ["The villa is not prepared for channels."];
  const out: string[] = [];
  if (found.account.status !== "active") out.push("The company's channel connection does not work. An administrator has to check it.");
  if (found.account.sendingStoppedAt) out.push("Sending is stopped for the whole company.");
  if (found.link.sendingStoppedAt) out.push("Sending is stopped for this villa.");
  const conns = await requireDb()
    .select({ channel: channelConnections.channel, listing: channelConnections.platformListing, plan: channelConnections.externalRatePlanId })
    .from(channelConnections)
    .where(and(eq(channelConnections.villaId, villaId), eq(channelConnections.transportAccountId, found.account.id)));
  if (!conns.some((c) => c.listing && c.plan)) out.push("Choose the villa's listing on at least one platform.");
  // Prices and channels are checked here in more detail (currency, a listing ready to map).
  for (const step of (await villaLaunchReadiness(actor.organizationId, villaId))?.steps ?? []) {
    if (step.mandatory && !step.done && step.key !== "prices" && step.key !== "channels") out.push(`${step.title}: ${step.detail}`);
  }
  const rates = await desiredRates(
    { villaId, organizationId: actor.organizationId, currency: found.link.currency, channels: ["airbnb"] },
    { from: baliDate(), to: addDaysIso(baliDate(), 30) },
  );
  if (!rates.ok) {
    out.push(rates.reason === "currency" ? `Prices must be in ${found.link.currency}, like the channel listing.` : "The villa has no prices.");
  }
  return out;
}

export async function goLive(actor: Actor, villaId: string, transportFor: TransportFor = openTransport): Promise<Result<{ live: string[]; failed: Array<{ channel: string; reason: string }> }>> {
  const problems = await goLiveProblems(actor, villaId);
  if (problems.length > 0) return fail(problems.join(" "));
  // The queue worker holds the same lease, so an older calendar can never land after a newer one.
  const link = await leaseVilla((await linkOf(actor, villaId))!.link.id);
  if (!link) return fail("Changes of this villa are being sent right now. Try again in a minute.");
  try {
    return await switchOn(actor, link, transportFor);
  } finally {
    await releaseVilla(link);
  }
}

async function switchOn(actor: Actor, link: ChannelVillaLink, transportFor: TransportFor): Promise<Result<{ live: string[]; failed: Array<{ channel: string; reason: string }> }>> {
  const db = requireDb();
  const { villaId } = link;
  const account = (await accountOf(actor.organizationId))!;
  let transport: ChannelTransport;
  try {
    transport = transportFor(account);
  } catch (err) {
    return fail(errorMessage(err));
  }
  const listing = listingOf(link);
  const conns = (
    await db
      .select()
      .from(channelConnections)
      .where(and(eq(channelConnections.villaId, villaId), eq(channelConnections.transportAccountId, account.id)))
  ).filter((c) => c.platformListing && c.externalRatePlanId && c.status !== "active");
  if (conns.length === 0) return fail("Every chosen channel of this villa is already live.");

  // From here on changes go to the queue for real, so none is lost while we prepare.
  const wasLive = link.mode === "live";
  if (!wasLive) await db.update(channelVillaLinks).set({ mode: "live", wentLiveAt: new Date(), wentLiveBy: actor.userId }).where(eq(channelVillaLinks.id, link.id));
  const giveBack = async (error: string) => {
    if (!wasLive) await db.update(channelVillaLinks).set({ mode: "observe", wentLiveAt: null, wentLiveBy: null }).where(eq(channelVillaLinks.id, link.id));
    return fail(error);
  };

  // 1. Put the right dates and prices in place, and read them back, BEFORE a platform listens.
  const range = { from: baliDate(), to: addDaysIso(baliDate(), HORIZON_NIGHTS) };
  try {
    const nights = await desiredAvailability(db, villaId, range);
    const a = await transport.pushAvailability(listing, availabilityRanges(nights));
    if (!a.ok) return giveBack(a.message);
    const channels = conns.map((c) => c.channel as SalesChannel);
    const rates = await desiredRates({ villaId, organizationId: actor.organizationId, currency: link.currency, channels }, range);
    const p = await transport.pushRates(listing, conns.flatMap((c) => rateRanges(c.externalRatePlanId!, rates.byChannel.get(c.channel as SalesChannel)!)));
    if (!p.ok) return giveBack(p.message);
    const refused = [...a.rejected, ...p.rejected];
    if (refused.length > 0) return giveBack(`Some dates or prices were refused: ${refused[0].reason}`);
    const has = await arrived(transport, listing, range, nights);
    if (!has) return giveBack("The dates have not arrived correctly yet. Nothing was switched on. Try again in a minute.");
  } catch (err) {
    return giveBack(errorMessage(err));
  }

  // 2. Only now link and activate, channel by channel.
  const live: string[] = [];
  const failed: Array<{ channel: string; reason: string }> = [];
  let unsure = false;
  for (const c of conns) {
    const channel = c.channel as SalesChannel;
    const choice = c.platformListing!;
    let channelId = c.externalChannelId;
    /** Does the platform take this villa's calendar from us? Null = it cannot be asked now. */
    const listens = async () => {
      if (!channelId) return false;
      const state = await transport.connectionState(channelId).catch(() => null);
      return state && state.active && state.ratePlanIds.includes(c.externalRatePlanId!);
    };
    try {
      // After an unsure attempt it may be linked already, and linking twice is refused.
      if (c.status !== "error" || !(await listens())) {
        channelId = await transport.mapListing({
          channel,
          channelId,
          listing,
          ratePlanId: c.externalRatePlanId!,
          platformPropertyId: choice.propertyNumber,
          platformListing: choice.listing,
          platformRateId: choice.rateId,
          title: `${channelName(channel)} ${choice.propertyNumber}`.trim(),
        });
        await db.update(channelConnections).set({ externalChannelId: channelId }).where(eq(channelConnections.id, c.id));
        const state = await transport.activate(channelId).catch(async (err) => {
          // The answer can get lost after the platform was switched on.
          if (await listens()) return { active: true, issues: [] };
          throw err;
        });
        if (!state.active && !(await listens())) throw new TransportError("not_ready", state.issues.join("; ") || "The platform is not ready.", "rejected");
      }
      await db
        .update(channelConnections)
        .set({ status: "active", connectedAt: new Date(), updatedAt: new Date() })
        .where(eq(channelConnections.id, c.id));
      live.push(channelName(channel));
      await pauseCalendarImport(actor, villaId, channel);
      await transport.importFutureReservations(channel, channelId!).catch(() => false);
    } catch (err) {
      let reason = errorMessage(err);
      if ((await listens()) !== false) {
        // It may be selling already, so it must keep hearing about taken nights.
        unsure = true;
        reason = `The platform did not confirm. Dates and prices are sent to be safe; press Go live again to finish. ${reason}`;
        await db.update(channelConnections).set({ status: "error", updatedAt: new Date() }).where(eq(channelConnections.id, c.id));
      }
      logger.error("channel not switched on", { area: "channel.go_live", villaId, channel, unsure, error: safeErrorText(err) });
      failed.push({ channel: channelName(channel), reason });
    }
  }
  if (live.length === 0 && unsure) return fail(failed.map((f) => `${f.channel}: ${f.reason}`).join(" "));
  if (live.length === 0) return giveBack(failed.map((f) => `${f.channel}: ${f.reason}`).join(" "));
  await db.update(channelTransportAccounts).set({ feedSignalAt: new Date() }).where(eq(channelTransportAccounts.id, account.id));
  await audit(actor, "channels.villa.go_live", "villa", villaId, { live, failed });
  return { ok: true, live, failed };
}

/** The service works through what it accepted in the background; give it a moment. */
async function arrived(t: ChannelTransport, l: ListingRef, range: { from: string; to: string }, nights: Array<{ date: string; units: number }>): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    const has = await t.readAvailability(l, range);
    if (nights.every((n) => (has.get(n.date) ?? 0) === n.units)) return true;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  return false;
}

/** One channel never feeds a villa twice. Dates it imported stay closed until the real bookings replace them. */
async function pauseCalendarImport(actor: Actor, villaId: string, channel: SalesChannel): Promise<void> {
  await requireDb().execute(sql`
    update channel_calendar_feeds f set status = 'paused', updated_at = now()
      from booking_channels c
     where c.id = f.booking_channel_id and f.villa_id = ${villaId} and f.organization_id = ${actor.organizationId}
       and f.status = 'active' and c.key in (${channel}, ${channel === "booking_com" ? "booking" : channel})`);
}

/** Is this channel of the villa connected for real? Then a calendar link may not feed it. */
export async function isConnectedDirectly(organizationId: string, villaId: string, bookingChannelId: string | null | undefined): Promise<boolean> {
  if (!bookingChannelId) return false;
  const rows = rowsOf(
    await requireDb().execute(sql`
      select 1 from channel_connections cc join booking_channels c on c.id = ${bookingChannelId}
       where cc.organization_id = ${organizationId} and cc.villa_id = ${villaId} and cc.status = 'active'
         and cc.transport_account_id is not null
         and cc.channel = case c.key when 'booking' then 'booking_com' else c.key end`),
  );
  return rows.length > 0;
}

export interface LeftoverNights {
  blockId: string;
  villaId: string;
  from: string;
  to: string;
  title: string;
}

/**
 * Nights a switched-off calendar link closed and no booking has claimed since.
 * Nobody refreshes them any more, so a person decides: still taken, or free.
 */
export async function leftoverNights(organizationId: string): Promise<LeftoverNights[]> {
  return rowsOf<LeftoverNights>(
    await requireDb().execute(sql`
      select b.id as "blockId", b.villa_id as "villaId", b.starts_at::date::text as "from", b.ends_at::date::text as "to", b.title
        from villa_calendar_blocks b
        join channel_villa_links l on l.villa_id = b.villa_id and l.organization_id = ${organizationId}
        left join channel_calendar_events e on e.id = b.source_id
        left join channel_calendar_feeds f on f.id = e.feed_id
        left join booking_channels c on c.id = f.booking_channel_id
       where b.status = 'active' and b.block_type = 'channel_hold' and b.source_type = 'channel_calendar_event' and b.ends_at > now()
         and (b.source_id is null or (f.status = 'paused' and exists (
               select 1 from channel_connections cc
                where cc.villa_id = b.villa_id and cc.status = 'active' and cc.transport_account_id is not null
                  and cc.channel = case c.key when 'booking' then 'booking_com' else c.key end)))
       order by b.starts_at`),
  );
}

export async function openLeftoverNights(actor: Actor, blockId: string): Promise<Result> {
  const block = (await leftoverNights(actor.organizationId)).find((b) => b.blockId === blockId);
  if (!block) return fail("These nights are open already.");
  await requireDb().execute(sql`update villa_calendar_blocks set status = 'cancelled', updated_at = now() where id = ${blockId} and villa_id = ${block.villaId}`);
  await audit(actor, "channels.leftover_nights.open", "villa", block.villaId, { from: block.from, to: block.to });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Stop and go
// ---------------------------------------------------------------------------

export type StopScope = { kind: "company" } | { kind: "villa"; villaId: string } | { kind: "channel"; connectionId: string };

/**
 * Emergency stop. For the company and a villa nothing leaves; changes wait and go
 * out after resuming. For one channel only its prices stop: free dates are shared by
 * all channels of the villa, and stopping them would invite double bookings.
 */
export async function setStopped(actor: Actor, scope: StopScope, stopped: boolean): Promise<Result> {
  const db = requireDb();
  const mark = { sendingStoppedAt: stopped ? new Date() : null, sendingStoppedBy: stopped ? actor.userId : null, updatedAt: new Date() };
  let target: { id: string; type: string } | undefined;
  if (scope.kind === "company") {
    const [r] = await db.update(channelTransportAccounts).set(mark).where(eq(channelTransportAccounts.organizationId, actor.organizationId)).returning({ id: channelTransportAccounts.id });
    target = r && { id: r.id, type: "channel_transport_account" };
  } else if (scope.kind === "villa") {
    const [r] = await db
      .update(channelVillaLinks)
      .set(mark)
      .where(and(eq(channelVillaLinks.villaId, scope.villaId), eq(channelVillaLinks.organizationId, actor.organizationId)))
      .returning({ id: channelVillaLinks.villaId });
    target = r && { id: r.id, type: "villa" };
  } else {
    const conn = await connectionOf(actor, scope.connectionId);
    if (conn) {
      await db
        .update(channelConnections)
        .set({ pricesStoppedAt: mark.sendingStoppedAt, pricesStoppedBy: mark.sendingStoppedBy, updatedAt: new Date() })
        .where(eq(channelConnections.id, conn.id));
      if (!stopped) await enqueueEverything({ organizationId: actor.organizationId, villaId: conn.villaId, channel: conn.channel, reason: "resumed", kinds: ["rates"] });
      target = { id: conn.id, type: "channel_connection" };
    }
  }
  if (!target) return fail("Nothing to stop here.");
  await audit(actor, stopped ? "channels.sending.stop" : "channels.sending.resume", target.type, target.id, { scope: scope.kind });
  return { ok: true };
}

/** Try what waits for a person again, now. */
export async function retryVilla(actor: Actor, villaId: string): Promise<Result<{ count: number }>> {
  const rows = await requireDb()
    .update(channelOutbox)
    .set({ status: "pending", attempts: 0, nextAttemptAt: new Date(), finishedAt: null })
    .where(
      and(
        eq(channelOutbox.organizationId, actor.organizationId),
        eq(channelOutbox.villaId, villaId),
        inArray(channelOutbox.status, ["needs_person", "pending"]),
        // A message to a guest is sent again from its conversation, never in bulk.
        inArray(channelOutbox.kind, ["availability", "rates", "restrictions"]),
      ),
    )
    .returning({ id: channelOutbox.id });
  if (rows.length > 0) await audit(actor, "channels.sending.retry", "villa", villaId, { count: rows.length });
  return { ok: true, count: rows.length };
}

// ---------------------------------------------------------------------------
// Guest messages and reviews
// ---------------------------------------------------------------------------

/** Read this villa's messages and reviews here, and answer them once the villa is live. */
export async function setMessages(actor: Actor, villaId: string, on: boolean, transportFor: TransportFor = openTransport): Promise<Result> {
  const found = await linkOf(actor, villaId);
  if (!found) return fail("Prepare the villa for channels first.");
  if (on) {
    try {
      await transportFor(found.account).turnOnMessages(listingOf(found.link));
    } catch (err) {
      return fail(errorMessage(err));
    }
  }
  await requireDb().update(channelVillaLinks).set({ messagesEnabledAt: on ? new Date() : null }).where(eq(channelVillaLinks.id, found.link.id));
  await audit(actor, on ? "channels.messages.on" : "channels.messages.off", "villa", villaId);
  return { ok: true };
}
