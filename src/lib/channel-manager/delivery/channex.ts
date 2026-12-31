import {
  TransportError,
  type AvailabilityRange,
  type BookedRoom,
  type ChannelCapabilities,
  type ChannelTransport,
  type ConnectionState,
  type ListingRef,
  type NightRange,
  type Page,
  type PlatformListing,
  type PlatformMessage,
  type PlatformReview,
  type PlatformThread,
  type RateRange,
  type RejectedItem,
  type ReservationChange,
  type SalesChannel,
  type SendResult,
  type VillaListingInput,
} from "./transport";
import type { ChannelReservationData } from "../types";
import { addDaysIso } from "@/features/availability/villa-availability";

/**
 * Channex adapter. Docs: https://docs.channex.io (read 2026-12-23).
 *
 * Not settled by the docs and therefore to be confirmed on the test environment
 * before the first real villa (docs/integrations/channel-delivery.md):
 *   - that `date_to` of an availability or price change is included. We always
 *     send the last night, and the daily check would report a shift by one;
 *   - the exact body of a single-listing mapping for Airbnb;
 *   - whether message lists take the general paging parameters, and the code of
 *     the messages application (the docs show it in an example only).
 */

const BASE = {
  staging: "https://staging.channex.io/api/v1",
  production: "https://app.channex.io/api/v1",
} as const;

const TIMEOUT_MS = 20_000;

/** adapter: name used by the connection API. names: how bookings call the platform. */
const CHANNELS: Record<SalesChannel, { adapter: string | null; names: string[]; cap: ChannelCapabilities }> = {
  airbnb: { adapter: "AirBNB", names: ["airbnb", "abb"], cap: cap({ messages: true, reviews: true, connect: "sign_in" }) },
  booking_com: { adapter: "BookingCom", names: ["bookingcom", "bdc"], cap: cap({ messages: true, reviews: true }) },
  agoda: { adapter: "Agoda", names: ["agoda", "ago"], cap: cap({}) },
  expedia: { adapter: "Expedia", names: ["expedia", "exp"], cap: cap({ messages: true, reviews: true }) },
  trip_com: { adapter: "Ctrip", names: ["ctrip", "tripcom", "ctp"], cap: cap({}) },
  vrbo: { adapter: "VRBO", names: ["vrbo", "vrb", "homeaway"], cap: cap({}) },
  hotels_com: { adapter: "HotelsCom", names: ["hotelscom", "htl"], cap: cap({}) },
};

function cap(o: Partial<ChannelCapabilities>): ChannelCapabilities {
  return { availability: true, rates: true, messages: false, reviews: false, content: false, connect: "property_id", ...o };
}

export function channelFromOtaName(name: unknown): SalesChannel | null {
  const key = String(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const [channel, c] of Object.entries(CHANNELS)) if (c.names.includes(key)) return channel as SalesChannel;
  return null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);

/** 12345n → "123.45". Our amounts always have two decimals, whatever the currency. */
export function minorToDecimal(minor: bigint): string {
  const abs = minor < 0n ? -minor : minor;
  return `${minor < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}

/** "123.45" → 12345n, without floating point. Null when it is not an amount. */
export function decimalToMinor(value: unknown): bigint | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value ?? "").trim());
  if (!m) return null;
  const frac = (m[3] ?? "").padEnd(3, "0");
  const minor = BigInt(m[2]) * 100n + BigInt(frac.slice(0, 2)) + (frac[2] >= "5" ? 1n : 0n);
  return m[1] ? -minor : minor;
}

export interface ChannexOptions {
  apiKey: string;
  environment: keyof typeof BASE;
  groupId?: string | null;
  fetch?: typeof globalThis.fetch;
  baseUrl?: string;
}

export class ChannexTransport implements ChannelTransport {
  readonly provider = "channex";
  private readonly base: string;

  constructor(private readonly opts: ChannexOptions) {
    this.base = opts.baseUrl ?? BASE[opts.environment];
  }

  capabilities(channel: SalesChannel): ChannelCapabilities {
    return CHANNELS[channel].cap;
  }

  /** One request, no retries: the outbox decides when to try again. */
  private async call(method: string, path: string, body?: unknown): Promise<Json> {
    let res: Response;
    let text: string;
    try {
      res = await (this.opts.fetch ?? globalThis.fetch)(this.base + path, {
        method,
        headers: { "user-api-key": this.opts.apiKey, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      text = await res.text();
    } catch (err) {
      const timedOut = err instanceof Error && err.name === "TimeoutError";
      throw new TransportError(timedOut ? "timeout" : "unreachable", timedOut ? "The delivery service did not answer in time." : "The delivery service cannot be reached.");
    }
    let json: Json = {};
    try {
      json = obj(JSON.parse(text));
    } catch {
      if (res.ok && text) throw new TransportError("bad_answer", "The delivery service sent an answer that cannot be read.");
    }
    if (res.ok) return json;

    const e = obj(json.errors);
    const code = str(e.code) ?? `http_${res.status}`;
    const reason = explain(e.details) ?? str(e.title) ?? `HTTP ${res.status}`;
    if (res.status === 429) {
      throw new TransportError(code, "Too many requests. Waiting before the next try.", "failed", retryAfterMs(res.headers.get("retry-after"), obj(e.details).retry_after));
    }
    if (res.status === 401 || res.status === 403) throw new TransportError(code, reason, "unauthorized");
    throw new TransportError(code, reason, res.status >= 500 ? "failed" : "rejected");
  }

  private async send(path: string, values: Json[]): Promise<SendResult> {
    if (values.length === 0) return { ok: true, taskIds: [], rejected: [] };
    try {
      const json = await this.call("POST", path, { values });
      // Refused items come back inside a 200 answer; the rest has been applied.
      const rejected: RejectedItem[] = (Array.isArray(obj(json.meta).warnings) ? (obj(json.meta).warnings as unknown[]) : []).map((w) => {
        const o = obj(w);
        const last = str(o.date_to) ?? str(o.date);
        return {
          from: str(o.date_from) ?? str(o.date),
          to: last ? addDaysIso(last, 1) : null,
          ratePlanId: str(o.rate_plan_id),
          reason: typeof w === "string" ? w : (explain(o.warning) ?? "Refused without a reason."),
        };
      });
      return { ok: true, taskIds: arr(json.data).flatMap((d) => str(d.id) ?? []), rejected };
    } catch (err) {
      if (!(err instanceof TransportError)) throw err;
      return { ok: false, kind: err.kind, code: err.code, message: err.message, retryAfterMs: err.retryAfterMs };
    }
  }

  async checkConnection(): Promise<{ ok: true; groupId: string | null } | { ok: false; message: string }> {
    try {
      const groups = arr((await this.call("GET", "/groups")).data);
      return { ok: true, groupId: str(groups[0]?.id) };
    } catch (err) {
      return { ok: false, message: err instanceof TransportError && err.kind === "unauthorized" ? "The key was not accepted." : errorMessage(err) };
    }
  }

  async createListing(v: VillaListingInput): Promise<ListingRef> {
    const propertyId = v.propertyId ?? (await this.createProperty(v));
    const room = await this.call("POST", "/room_types", {
      room_type: { property_id: propertyId, title: v.roomTitle ?? v.title, count_of_rooms: v.units ?? 1, occ_adults: v.maxGuests, occ_children: 0, occ_infants: 0 },
    });
    return { propertyId, roomTypeId: requireId(room) };
  }

  async resizeListing(l: ListingRef, units: number): Promise<void> {
    await this.call("PUT", `/room_types/${enc(l.roomTypeId)}`, { room_type: { count_of_rooms: units } });
  }

  private async createProperty(v: VillaListingInput): Promise<string> {
    const property = await this.call("POST", "/properties", {
      property: {
        title: v.title,
        currency: v.currency,
        timezone: v.timezone,
        country: v.country,
        property_type: "villa",
        ...(v.city ? { city: v.city } : {}),
        ...(v.address ? { address: v.address } : {}),
        ...(v.latitude && v.longitude ? { latitude: v.latitude, longitude: v.longitude } : {}),
        ...(v.email ? { email: v.email } : {}),
        ...(this.opts.groupId ? { group_id: this.opts.groupId } : {}),
        // Availability is ours alone: the service must not change it by itself.
        settings: {
          allow_availability_autoupdate_on_modification: false,
          allow_availability_autoupdate_on_cancellation: false,
          min_stay_type: "arrival",
          state_length: 500,
        },
      },
    });
    return requireId(property);
  }

  async createRatePlan(i: Parameters<ChannelTransport["createRatePlan"]>[0]): Promise<string> {
    const json = await this.call("POST", "/rate_plans", {
      rate_plan: {
        title: i.title,
        property_id: i.listing.propertyId,
        room_type_id: i.listing.roomTypeId,
        currency: i.currency,
        sell_mode: "per_room",
        rate_mode: "manual",
        // Closed until our own prices arrive.
        stop_sell: true,
        options: [{ occupancy: i.maxGuests, is_primary: true, rate: minorToDecimal(i.priceMinor) }],
      },
    });
    return requireId(json);
  }

  async signInLink(i: Parameters<ChannelTransport["signInLink"]>[0]): Promise<string> {
    if (CHANNELS[i.channel].cap.connect !== "sign_in") throw new TransportError("not_supported", "This platform is connected by its property number.", "rejected");
    const json = await this.call("POST", "/meta/airbnb/connection_link", {
      connection_link: {
        group_id: this.opts.groupId,
        properties: [i.listing.propertyId],
        redirect_uri: i.returnUrl,
        failure_redirect_uri: i.failureUrl,
        token: i.state,
        settings: { min_stay_type: "Arrival", booking_amount_settings: "Total Paid Amount" },
      },
    });
    const url = str(obj(obj(json.data).attributes).url);
    if (!url || !/^https:\/\//.test(url)) throw new TransportError("bad_answer", "The platform did not return a sign-in page.");
    return url;
  }

  async connectByPropertyId(i: Parameters<ChannelTransport["connectByPropertyId"]>[0]) {
    const body = { channel: this.adapter(i.channel), settings: { hotel_id: i.platformPropertyId } };
    const test = obj((await this.call("POST", "/channels/test_connection", body)).data);
    if (test.success !== true) {
      return { ok: false as const, message: explain(test.errors) ?? "The platform did not confirm this property number. Check the number and that the connection is allowed in the platform's own settings." };
    }
    const details = obj((await this.call("POST", "/channels/mapping_details", body)).data);
    return { ok: true as const, listings: arr(details.rooms).map((r) => toListing(r, details)) };
  }

  async listListings(i: { channel: SalesChannel; channelId: string }): Promise<PlatformListing[]> {
    if (i.channel !== "airbnb") {
      const ch = obj(obj((await this.call("GET", `/channels/${enc(i.channelId)}`)).data).attributes);
      const details = obj((await this.call("POST", "/channels/mapping_details", { channel: ch.channel, settings: ch.settings })).data);
      return arr(details.rooms).map((r) => toListing(r, details));
    }
    const json = await this.call("GET", `/channels/${enc(i.channelId)}/action/listings`);
    return arr(obj(obj(json.data).listing_id_dictionary).values).flatMap((l) => {
      const id = str(l.id);
      return id ? [{ id, title: str(l.title) ?? id, rates: [] }] : [];
    });
  }

  async mapListing(i: Parameters<ChannelTransport["mapListing"]>[0]): Promise<string> {
    if (i.channel === "airbnb") {
      if (!i.channelId) throw new TransportError("not_connected", "Sign in to the platform first.", "rejected");
      await this.call("POST", `/channels/${enc(i.channelId)}/mappings`, {
        mapping: { rate_plan_id: i.ratePlanId, settings: { listing_id: i.platformListing.id } },
      });
      return i.channelId;
    }
    const rate = i.platformListing.rates.find((r) => r.id === i.platformRateId) ?? i.platformListing.rates[0];
    if (!rate) throw new TransportError("no_rate", "This room has no rate at the platform. Create one there first.", "rejected");
    const rate_plans = [{ rate_plan_id: i.ratePlanId, settings: rate.settings }];
    if (i.channelId) {
      // The list is replaced as a whole, and another type of the same hotel may be in it.
      const there = arr(obj(obj((await this.call("GET", `/channels/${enc(i.channelId)}`)).data).attributes).rate_plans)
        .filter((r) => str(r.rate_plan_id) && r.rate_plan_id !== i.ratePlanId)
        .map((r) => ({ rate_plan_id: r.rate_plan_id, settings: r.settings }));
      await this.call("PUT", `/channels/${enc(i.channelId)}`, { channel: { channel: this.adapter(i.channel), rate_plans: [...there, ...rate_plans] } });
      return i.channelId;
    }
    return requireId(
      await this.call("POST", "/channels", {
        channel: {
          channel: this.adapter(i.channel),
          group_id: this.opts.groupId,
          title: i.title,
          properties: [i.listing.propertyId],
          settings: { hotel_id: i.platformPropertyId },
          rate_plans,
        },
      }),
    );
  }

  async activate(channelId: string): Promise<ConnectionState> {
    const ready = await this.call("POST", `/channels/${enc(channelId)}/check_readiness`);
    const issues = (Array.isArray(ready.data) ? ready.data : []).map((i) => (typeof i === "string" ? i : (explain(i) ?? "Not ready.")));
    if (issues.length > 0) return { channelId, active: false, issues, ratePlanIds: [] };
    await this.call("POST", `/channels/${enc(channelId)}/activate`);
    return { channelId, active: true, issues: [], ratePlanIds: [] };
  }

  async deactivate(channelId: string): Promise<void> {
    await this.call("POST", `/channels/${enc(channelId)}/deactivate`);
  }

  async importFutureReservations(channel: SalesChannel, channelId: string): Promise<boolean> {
    if (channel !== "airbnb") return false;
    await this.call("POST", `/channels/${enc(channelId)}/execute/load_future_reservations`);
    return true;
  }

  async currentTerms(channel: SalesChannel, channelId: string, listingId: string) {
    if (channel !== "airbnb") return null;
    const data = obj((await this.call("GET", `/channels/${enc(channelId)}/action/listing_details?listing_id=${enc(listingId)}`)).data);
    const d = data.attributes ? obj(data.attributes) : data;
    const pricing = obj(d.pricing_settings);
    const rules = obj(d.availability_rules);
    return {
      priceMinor: decimalToMinor(pricing.default_daily_price),
      currency: str(pricing.currency) ?? str(pricing.listing_currency),
      minStay: Number(rules.default_min_nights) || null,
    };
  }

  async connectionState(channelId: string): Promise<ConnectionState> {
    const a = obj(obj((await this.call("GET", `/channels/${enc(channelId)}`)).data).attributes);
    return { channelId, active: a.is_active === true, issues: [], ratePlanIds: arr(a.rate_plans).flatMap((r) => str(r.rate_plan_id) ?? []) };
  }

  pushAvailability(l: ListingRef, ranges: AvailabilityRange[]): Promise<SendResult> {
    return this.send(
      "/availability",
      ranges.map((r) => ({ property_id: l.propertyId, room_type_id: l.roomTypeId, ...dates(r), availability: r.units })),
    );
  }

  pushRates(l: ListingRef, ranges: RateRange[]): Promise<SendResult> {
    return this.send(
      "/restrictions",
      ranges.map((r) => ({
        property_id: l.propertyId,
        rate_plan_id: r.ratePlanId,
        ...dates(r),
        ...(r.priceMinor !== null ? { rate: minorToDecimal(r.priceMinor) } : {}),
        min_stay_arrival: Math.max(1, r.minStay),
        stop_sell: r.closed,
        closed_to_arrival: r.closedToArrival,
        closed_to_departure: r.closedToDeparture,
      })),
    );
  }

  async readAvailability(l: ListingRef, range: NightRange): Promise<Map<string, number>> {
    const json = await this.call("GET", `/availability?${span(l, range)}`);
    return new Map(Object.entries(obj(obj(json.data)[l.roomTypeId])).map(([d, n]) => [d, Number(n)]));
  }

  async readRates(l: ListingRef, range: NightRange) {
    const json = await this.call("GET", `/restrictions?${span(l, range)}&filter[restrictions]=rate,min_stay_arrival,stop_sell,closed_to_arrival,closed_to_departure`);
    return new Map(
      Object.entries(obj(json.data)).map(([plan, days]) => [
        plan,
        new Map(
          Object.entries(obj(days)).map(([d, v]) => {
            const o = obj(v);
            const price = decimalToMinor(o.rate);
            return [d, { priceMinor: price === 0n ? null : price, minStay: Number(o.min_stay_arrival ?? 1), closed: o.stop_sell === true, closedToArrival: o.closed_to_arrival === true, closedToDeparture: o.closed_to_departure === true }] as const;
          }),
        ),
      ]),
    );
  }

  async fetchReservationChanges(): Promise<ReservationChange[]> {
    const json = await this.call("GET", "/booking_revisions/feed?order[inserted_at]=asc");
    return arr(json.data).flatMap((d) => {
      const a = obj(d.attributes);
      const revisionId = str(d.id) ?? str(a.id);
      const bookingId = str(a.booking_id);
      if (!revisionId || !bookingId) return [];
      return [
        {
          revisionId,
          bookingId,
          propertyId: str(a.property_id),
          channel: channelFromOtaName(a.ota_name),
          channelLabel: str(a.ota_name) ?? "unknown",
          revisedAt: utc(str(a.inserted_at)) ?? new Date(),
          payload: withoutCard(a),
        },
      ];
    });
  }

  readReservation(p: Record<string, unknown>): ChannelReservationData {
    const channel = channelFromOtaName(p.ota_name);
    const code = str(p.ota_reservation_code) ?? str(p.booking_id);
    const checkIn = str(p.arrival_date);
    const checkOut = str(p.departure_date);
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!code || !checkIn || !checkOut || !day.test(checkIn) || !day.test(checkOut) || checkIn >= checkOut) {
      throw new TransportError("bad_booking", "The booking has no number or no valid dates.", "rejected");
    }
    const total = decimalToMinor(p.amount);
    const currency = str(p.currency);
    const status = str(p.status) ?? "new";
    // Without an amount nothing sensible can be recorded, except that it is cancelled.
    if ((total === null || !currency) && status !== "cancelled") {
      throw new TransportError("bad_booking", "The booking has no amount or currency.", "rejected");
    }
    const c = obj(p.customer);
    const guests = obj(p.occupancy);
    const commission = decimalToMinor(p.ota_commission);
    const rooms = arr(p.rooms);
    const notes = [str(p.notes), rooms.length > 1 ? `Booked as ${rooms.length} rooms at the platform.` : null].filter(Boolean).join("\n");
    return {
      externalReservationId: code,
      externalStatus: status,
      guest: {
        firstName: str(c.name) ?? "Guest",
        lastName: str(c.surname) ?? "",
        email: str(c.mail) ?? undefined,
        phone: str(c.phone) ?? undefined,
        country: str(c.country) ?? undefined,
      },
      checkIn: new Date(`${checkIn}T00:00:00Z`),
      checkOut: new Date(`${checkOut}T00:00:00Z`),
      adults: Number(guests.adults) || 1,
      children: Number(guests.children) || 0,
      infants: Number(guests.infants) || 0,
      totalAmountMinor: total ?? 0n,
      currency: currency ?? "USD",
      ...(commission !== null ? { commissionMinor: commission } : {}),
      // Airbnb always collects; elsewhere the platform says so, else the guest pays us.
      paymentCollectedBy: p.payment_collect === "ota" || (channel === "airbnb" && !p.payment_collect) ? "channel" : "hotel_collect",
      specialRequests: notes || undefined,
      reservationCreatedAt: utc(str(p.inserted_at)) ?? new Date(),
      // The full copy lives in channel_revisions, with a retention period.
      rawPayload: {},
    };
  }

  readRooms(p: Record<string, unknown>): BookedRoom[] {
    const day = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(str(v) ?? "") ? str(v) : null);
    return arr(p.rooms).map((r) => {
      const guests = obj(r.occupancy);
      const from = day(r.checkin_date);
      const to = day(r.checkout_date);
      const dated = from !== null && to !== null && from < to;
      return {
        roomTypeId: str(r.room_type_id),
        from: dated ? from : null,
        to: dated ? to : null,
        amountMinor: decimalToMinor(r.amount),
        adults: Number(guests.adults) || null,
        children: Number(guests.children) || null,
      };
    });
  }

  async acknowledge(revisionId: string): Promise<void> {
    await this.call("POST", `/booking_revisions/${enc(revisionId)}/ack`);
  }

  async turnOnMessages(l: ListingRef): Promise<void> {
    const installed = arr((await this.call("GET", "/applications/installed")).data).some((d) => {
      const a = obj(d.attributes);
      return a.property_id === l.propertyId && a.application_code === MESSAGES_APP && a.is_active !== false;
    });
    if (installed) return;
    await this.call("POST", "/applications/install", {
      application_installation: { property_id: l.propertyId, application_code: MESSAGES_APP },
    });
  }

  async listThreads(page: number): Promise<Page<PlatformThread>> {
    const json = await this.call("GET", `/message_threads?${paging(page)}&order[inserted_at]=desc`);
    return pageOf(json, page, (d) => {
      const a = obj(d.attributes);
      const id = str(d.id) ?? str(a.id);
      if (!id) return null;
      return {
        threadId: id,
        propertyId: related(d, "property"),
        bookingId: related(d, "booking"),
        channel: channelFromOtaName(a.provider),
        guestName: str(a.title),
        state: `${str(a.message_count) ?? ""}|${str(a.last_message_received_at) ?? ""}|${str(a.updated_at) ?? ""}|${related(d, "booking") ?? ""}`,
      };
    });
  }

  async listMessages(threadId: string): Promise<PlatformMessage[]> {
    const out: PlatformMessage[] = [];
    for (let page = 1; page <= 10; page++) {
      const p = pageOf(await this.call("GET", `/message_threads/${enc(threadId)}/messages?${paging(page)}&order[inserted_at]=desc`), page, (d) => {
        const a = obj(d.attributes);
        const id = str(d.id) ?? str(a.id);
        const at = utc(str(a.inserted_at));
        if (!id || !at) return null;
        const from = a.sender === "guest" ? ("guest" as const) : a.sender === "property" ? ("property" as const) : ("platform" as const);
        return { messageId: id, from, text: str(a.message) ?? "", attachments: Array.isArray(a.attachments) ? a.attachments.length : 0, at };
      });
      out.push(...p.items);
      if (!p.more) break;
    }
    return out.sort((x, y) => x.at.getTime() - y.at.getTime());
  }

  async sendMessage(threadId: string, text: string): Promise<string | null> {
    const json = await this.call("POST", `/message_threads/${enc(threadId)}/messages`, { message: { message: text } });
    return str(obj(json.data).id);
  }

  async listReviews(page: number): Promise<Page<PlatformReview>> {
    return pageOf(await this.call("GET", `/reviews?${paging(page)}&order[received_at]=desc`), page, (d) => {
      const a = obj(d.attributes);
      const id = str(d.id) ?? str(a.id);
      if (!id) return null;
      const score = Number(a.overall_score);
      return {
        reviewId: id,
        propertyId: related(d, "property"),
        channel: channelFromOtaName(a.ota),
        reservationCode: str(a.ota_reservation_id),
        guestName: str(a.guest_name),
        score: a.overall_score !== null && Number.isFinite(score) && score >= 0 && score <= 10 ? score : null,
        scores: arr(a.scores).flatMap((s) => {
          const category = str(s.category);
          const n = Number(s.score);
          return category && s.score !== null && Number.isFinite(n) ? [{ category, score: n }] : [];
        }),
        text: str(a.content),
        reply: a.is_replied === true ? (str(a.reply) ?? "") : str(a.reply),
        hidden: a.is_hidden === true,
        receivedAt: utc(str(a.received_at) ?? str(a.inserted_at)) ?? new Date(),
      };
    });
  }

  async replyToReview(reviewId: string, text: string): Promise<void> {
    await this.call("POST", `/reviews/${enc(reviewId)}/reply`, { reply: { reply: text } });
  }

  async registerWebhook(i: { url: string; secret: string }): Promise<string> {
    return requireId(
      await this.call("POST", "/webhooks", {
        webhook: {
          callback_url: i.url,
          event_mask: "message;review;updated_review;message_thread_booking_assigned;booking;booking_unmapped_room;booking_unmapped_rate;non_acked_booking;sync_error;rate_error;disconnect_channel;disconnect_listing",
          is_global: true,
          is_active: true,
          // A signal only: bookings are read from the feed, so no guest data travels here.
          send_data: false,
          headers: { "x-arconique-signal": i.secret },
        },
      }),
    );
  }

  private adapter(channel: SalesChannel): string {
    const a = CHANNELS[channel].adapter;
    if (!a) throw new TransportError("not_supported", "This platform cannot be connected yet.", "rejected");
    return a;
  }
}

const enc = encodeURIComponent;
const MESSAGES_APP = "channex_messages";
const PAGE_SIZE = 100;
const paging = (page: number) => `pagination[page]=${page}&pagination[limit]=${PAGE_SIZE}`;
const related = (d: Json, name: string): string | null => str(obj(obj(obj(d.relationships)[name]).data).id);

/** A list answer as a page. An answer without `meta` counts as the last page. */
function pageOf<T>(json: Json, page: number, read: (d: Json) => T | null): Page<T> {
  const rows = arr(json.data);
  const meta = obj(json.meta);
  const limit = Number(meta.limit) || PAGE_SIZE;
  return { items: rows.flatMap((d) => read(d) ?? []), more: rows.length > 0 && Number(meta.total) > page * limit };
}
/** The last night is included on their side; ours is the first night not included. */
const dates = (r: NightRange) => ({ date_from: r.from, date_to: addDaysIso(r.to, -1) });
const span = (l: ListingRef, r: NightRange) =>
  `filter[property_id]=${enc(l.propertyId)}&filter[date][gte]=${r.from}&filter[date][lte]=${addDaysIso(r.to, -1)}`;

function requireId(json: Json): string {
  const id = str(obj(json.data).id) ?? str(obj(obj(json.data).attributes).id);
  if (!id) throw new TransportError("bad_answer", "The delivery service did not return an id.");
  return id;
}

/** Their timestamps carry no zone and mean UTC. */
function utc(v: string | null): Date | null {
  if (!v) return null;
  const d = new Date(/(?:Z|[+-]\d\d:?\d\d)$/.test(v) ? v : `${v}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Card details are never stored, not even masked. */
function withoutCard(a: Json): Json {
  const { guarantee: _card, raw_message: _raw, ...rest } = a;
  return rest;
}

function toListing(room: Json, details: Json): PlatformListing {
  const rates = Array.isArray(room.rates) ? arr(room.rates) : [];
  return {
    id: str(room.id) ?? "",
    title: str(room.title) ?? str(room.id) ?? "",
    rates: rates.map((r) => {
      const occupancies = (Array.isArray(r.occupancies) ? r.occupancies : []).map(Number).filter(Number.isFinite);
      return {
        id: str(r.id) ?? "",
        title: str(r.title) ?? str(r.id) ?? "",
        settings: {
          room_type_code: room.id,
          rate_plan_code: r.id,
          occupancy: Math.max(Number(r.max_persons) || 1, ...occupancies),
          pricing_type: r.pricing ?? details.pricing_type,
          primary_occ: true,
          ...(r.readonly !== undefined ? { readonly: r.readonly } : {}),
        },
      };
    }),
  };
}

/** {"rate": ["must be greater than 0"]} → "rate: must be greater than 0" */
function explain(details: unknown): string | null {
  if (typeof details === "string") return details.slice(0, 300) || null;
  if (Array.isArray(details)) return details.map((d) => explain(d)).filter(Boolean).join("; ").slice(0, 300) || null;
  const parts = Object.entries(obj(details)).map(([k, v]) => `${k}: ${explain(v) ?? String(v)}`);
  return parts.length > 0 ? parts.join("; ").slice(0, 300) : null;
}

function retryAfterMs(header: string | null, detail: unknown): number {
  const seconds = Number(header ?? detail);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  const until = header ? Date.parse(header) - Date.now() : NaN;
  return Number.isFinite(until) && until > 0 ? until : 60_000;
}

export function errorMessage(err: unknown): string {
  return err instanceof TransportError ? err.message : "Something went wrong while talking to the delivery service.";
}
