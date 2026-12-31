// A stateful stand-in for the delivery service, answering the requests our adapter
// makes in the shapes its documentation describes. It is NOT the real test
// environment: it proves our logic, not that the service behaves as documented.
import { randomUUID } from "node:crypto";

type Json = Record<string, any>;
const addDay = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

export class FakeChannex {
  key = "test-key-0123456789";
  calls: Array<{ method: string; path: string; body: Json | null; at: number }> = [];
  properties = new Map<string, Json>();
  roomTypes = new Map<string, Json>();
  availability = new Map<string, Map<string, number>>(); // room type → date → units
  restrictions = new Map<string, Map<string, Json>>(); // rate plan → date → values
  channels = new Map<string, Json>();
  feed: Array<{ id: string; attributes: Json }> = [];
  acked: string[] = [];
  listings = [{ id: "L1", title: "Sea villa" }, { id: "L2", title: "Rice villa" }];
  /** What the platform received: only an active channel passes anything on. */
  platformSyncs: Array<{ channelId: string; availability: Json; at: number }> = [];
  down = false;
  busySeconds = 0;
  /** Kinds of room the hotel has at Booking.com. */
  hotelRooms = 1;
  /** A price under this is refused as a warning inside a 200 answer. */
  minRate = 1;
  dropWrites = false;
  loseAcks = 0;
  /** The next activation works, but its answer never comes back. */
  loseActivation = false;
  downAfterActivation = false;
  datesFail = false;
  /** Properties whose messages application is installed. */
  messaging = new Set<string>();
  threads = new Map<string, Json & { messages: Json[] }>();
  reviews = new Map<string, Json>();
  /** The next message arrives, but its answer never comes back. */
  loseMessageAnswer = false;
  messageRefusal = "";

  install() {
    globalThis.fetch = ((u: string, i: RequestInit) => this.handle(String(u), i)) as typeof fetch;
  }
  count(path: string) {
    return this.calls.filter((c) => c.method === "POST" && c.path === path).length;
  }

  private async handle(url: string, init: RequestInit): Promise<Response> {
    const base = "https://staging.channex.io/api/v1";
    if (!url.startsWith(base)) throw new Error("network is not allowed in this test: " + url);
    const u = new URL(url);
    const path = u.pathname.replace("/api/v1", "");
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const method = init.method ?? "GET";
    this.calls.push({ method, path, body, at: Date.now() });
    if (this.down) throw new TypeError("fetch failed");
    const ok = (o: Json, status = 200) => new Response(JSON.stringify(o), { status });
    const err = (status: number, code: string, details: unknown = {}, headers = {}) =>
      new Response(JSON.stringify({ errors: { code, title: code, details } }), { status, headers });
    if ((init.headers as Json)["user-api-key"] !== this.key) return err(401, "unauthorized");
    if (this.busySeconds && ["/availability", "/restrictions"].includes(path) && method === "POST") {
      return err(429, "http_too_many_requests", { retry_after: this.busySeconds }, { "retry-after": String(this.busySeconds) });
    }
    const page = (rows: Json[], type: string) => {
      const n = Number(u.searchParams.get("pagination[page]") ?? 1), limit = Number(u.searchParams.get("pagination[limit]") ?? 10);
      return ok({ data: rows.slice((n - 1) * limit, n * limit).map((r) => ({ type, ...r })), meta: { page: n, limit, total: rows.length } });
    };
    if (path === "/applications/installed") return ok({ data: [...this.messaging].map((p) => ({ type: "application_installation", id: p, attributes: { property_id: p, application_code: "channex_messages", is_active: true } })) });
    if (path === "/applications/install") { this.messaging.add(body.application_installation.property_id); return ok({ data: { type: "application_installation", id: "ai-1", attributes: {} } }, 201); }
    if (path === "/message_threads" || path === "/reviews" || path.startsWith("/message_threads/") || path.startsWith("/reviews/")) {
      if (this.messaging.size === 0) return err(403, "forbidden");
      const newest = (a: Json, b: Json) => (a.attributes.inserted_at < b.attributes.inserted_at ? 1 : -1);
      if (path === "/message_threads") return page([...this.threads].map(([id, t]) => ({ id, attributes: { title: t.guest, provider: t.provider, is_closed: false, message_count: t.messages.length, last_message_received_at: t.messages.at(-1)?.attributes.inserted_at, inserted_at: t.at, updated_at: t.messages.at(-1)?.attributes.inserted_at }, relationships: { property: { data: { id: t.property } }, ...(t.booking ? { booking: { data: { id: t.booking } } } : {}) } })).sort(newest), "message_thread");
      const talk = /^\/message_threads\/([^/]+)\/messages$/.exec(path);
      if (talk) {
        const t = this.threads.get(talk[1]);
        if (!t) return err(404, "not_found");
        if (method === "GET") return page([...t.messages].sort(newest), "message");
        if (this.messageRefusal) return err(422, "validation_error", { message: [this.messageRefusal] });
        const id = this.say(talk[1], body.message.message, "property");
        if (this.loseMessageAnswer) { this.loseMessageAnswer = false; throw new TypeError("fetch failed"); }
        return ok({ data: { type: "message", id, attributes: { message: body.message.message, sender: "property" } } });
      }
      if (path === "/reviews") return page([...this.reviews].map(([id, r]) => ({ id, attributes: r.attributes, relationships: { property: { data: { id: r.property } } } })).sort((a, b) => (a.attributes.received_at < b.attributes.received_at ? 1 : -1)), "review");
      const reply = /^\/reviews\/([^/]+)\/reply$/.exec(path);
      if (reply) { const r = this.reviews.get(reply[1]); if (!r) return err(404, "not_found"); Object.assign(r.attributes, { reply: body.reply.reply, is_replied: true }); return ok({ data: { type: "review", id: reply[1], attributes: r.attributes } }); }
    }
    const created = (type: string, attributes: Json) => { const id = randomUUID(); return { id, answer: ok({ data: { type, id, attributes: { id, ...attributes } } }, 201) }; };

    if (path === "/groups") return ok({ data: [{ type: "group", id: "g-1", attributes: { id: "g-1", title: "Main" } }] });
    if (path === "/webhooks" && method === "POST") return created("webhook", body.webhook).answer;
    if (path === "/properties" && method === "POST") { const c = created("property", body.property); this.properties.set(c.id, body.property); return c.answer; }
    if (path === "/room_types" && method === "POST") { const c = created("room_type", body.room_type); this.availability.set(c.id, new Map()); this.roomTypes.set(c.id, body.room_type); return c.answer; }
    const room = /^\/room_types\/([^/]+)$/.exec(path);
    if (room && method === "PUT") { Object.assign(this.roomTypes.get(room[1])!, body.room_type); return ok({ data: { type: "room_type", id: room[1], attributes: {} } }); }
    if (path === "/rate_plans" && method === "POST") { const c = created("rate_plan", body.rate_plan); this.restrictions.set(c.id, new Map()); return c.answer; }

    if (path === "/availability" && method === "POST") {
      if (this.datesFail) return err(500, "internal");
      if (!this.dropWrites) for (const v of body.values) for (let d = v.date_from; d <= v.date_to; d = addDay(d, 1)) this.availability.get(v.room_type_id)!.set(d, v.availability);
      for (const [id, c] of this.channels) if (c.is_active) this.platformSyncs.push({ channelId: id, availability: body.values, at: Date.now() });
      return ok({ data: [{ id: randomUUID(), type: "task" }], meta: { message: "Success", warnings: [] } });
    }
    if (path === "/restrictions" && method === "POST") {
      const warnings: Json[] = [];
      for (const v of body.values) {
        if (v.rate !== undefined && Number(v.rate) < this.minRate) { warnings.push({ ...v, warning: { rate: ["is too low for this platform"] } }); continue; }
        if (!this.dropWrites) for (let d = v.date_from; d <= v.date_to; d = addDay(d, 1)) {
          const days = this.restrictions.get(v.rate_plan_id)!;
          days.set(d, { ...(days.get(d) ?? { rate: "0.00" }), ...("rate" in v ? { rate: v.rate } : {}), min_stay_arrival: v.min_stay_arrival, stop_sell: v.stop_sell, closed_to_arrival: v.closed_to_arrival, closed_to_departure: v.closed_to_departure });
        }
      }
      return ok({ data: [{ id: randomUUID(), type: "task" }], meta: { message: "Success", warnings } });
    }
    const from = u.searchParams.get("filter[date][gte]")!, to = u.searchParams.get("filter[date][lte]")!;
    const pick = (m: Map<string, unknown>) => Object.fromEntries([...m].filter(([d]) => d >= from && d <= to));
    if (path === "/availability") return ok({ data: Object.fromEntries([...this.availability].map(([k, m]) => [k, pick(m)])) });
    if (path === "/restrictions") return ok({ data: Object.fromEntries([...this.restrictions].map(([k, m]) => [k, pick(m)])) });

    if (path === "/booking_revisions/feed") return ok({ data: this.feed.slice(0, 10).map((r) => ({ type: "booking_revision", ...r })), meta: { total: this.feed.length } });
    const ack = /^\/booking_revisions\/(.+)\/ack$/.exec(path);
    if (ack) {
      if (this.loseAcks > 0) { this.loseAcks--; return err(503, "timeout"); }
      this.feed = this.feed.filter((r) => r.id !== ack[1]); this.acked.push(ack[1]);
      return ok({ meta: { message: "Success" } });
    }

    if (path === "/meta/airbnb/connection_link") {
      const id = randomUUID();
      this.channels.set(id, { channel: "AirBNB", is_active: false, mappings: [] });
      return ok({ data: { type: "connection_link", attributes: { url: `https://www.airbnb.com/oauth2/auth?channel=${id}` } } });
    }
    if (path === "/channels/test_connection") return ok({ data: { success: body.settings.hotel_id === "6519420", errors: null } });
    if (path === "/channels/mapping_details") return ok({ data: { pricing_type: "Standard", rooms: [1001, 1002].slice(0, this.hotelRooms).map((id) => ({ id, title: `Villa ${id}`, rates: [{ id: id - 500, title: "Standard", max_persons: 4, occupancies: [4], pricing: "Standard", readonly: false }] })) } });
    if (path === "/channels" && method === "POST") { const c = created("channel", body.channel); this.channels.set(c.id, { ...body.channel, is_active: false, mappings: body.channel.rate_plans }); return c.answer; }
    const ch = /^\/channels\/([^/]+)(\/.*)?$/.exec(path);
    if (ch) {
      const c = this.channels.get(ch[1]);
      if (!c) return err(404, "not_found");
      if (!ch[2] && method === "PUT" && body.channel.rate_plans) c.mappings = body.channel.rate_plans;
      if (!ch[2]) return ok({ data: { type: "channel", id: ch[1], attributes: { ...c, rate_plans: c.mappings } } });
      if (ch[2] === "/action/listings") return ok({ data: { listing_id_dictionary: { values: this.listings } } });
      if (ch[2] === "/action/listing_details") return ok({ data: { pricing_settings: { default_daily_price: 180, currency: "USD" }, availability_rules: { default_min_nights: 2 } } });
      if (ch[2] === "/mappings") { c.mappings.push(body.mapping); return created("channel_rate_plan", body.mapping).answer; }
      if (ch[2] === "/check_readiness") return ok({ data: c.mappings.length ? [] : ["Map at least one rate"] });
      if (ch[2] === "/activate") {
        c.is_active = true;
        if (this.loseActivation) { this.loseActivation = false; this.down = this.downAfterActivation; throw new TypeError("fetch failed"); }
        this.platformSyncs.push({ channelId: ch[1], availability: Object.fromEntries([...this.availability].map(([k, m]) => [k, Object.fromEntries(m)])), at: Date.now() });
        return ok({ meta: { message: "Success" } });
      }
      if (ch[2] === "/execute/load_future_reservations") return ok({ meta: { message: "Success" } });
    }
    return err(404, "not_found", { path });
  }

  /** A conversation on a platform. */
  thread(p: { property: string; guest: string; provider?: string; booking?: string }): string {
    const id = randomUUID();
    this.threads.set(id, { property: p.property, guest: p.guest, provider: p.provider ?? "Airbnb", booking: p.booking, at: new Date().toISOString().replace("Z", ""), messages: [] });
    return id;
  }
  say(threadId: string, message: string, sender = "guest", at = new Date()): string {
    const id = randomUUID();
    this.threads.get(threadId)!.messages.push({ id, attributes: { id, message, sender, attachments: [], inserted_at: at.toISOString().replace("Z", "") } });
    return id;
  }
  review(p: { property: string; code: string; ota?: string; score: number; text: string | null; hidden?: boolean; at?: string }): string {
    const id = randomUUID();
    this.reviews.set(id, { property: p.property, attributes: { ota: p.ota ?? "Airbnb", ota_reservation_id: p.code, guest_name: "Ann", overall_score: p.score, content: p.text, is_hidden: p.hidden ?? false, is_replied: false, reply: null, scores: [{ category: "clean", score: 10 }, { category: "communication", score: 8 }], received_at: p.at ?? new Date().toISOString().replace("Z", "") } });
    return id;
  }

  /** A guest books, changes or cancels on a platform. Returns the revision id. */
  revision(p: { property: string; code: string; status?: "new" | "modified" | "cancelled"; from: string; to: string; ota?: string; amount?: string; at?: string; extra?: Json }): string {
    const id = randomUUID();
    this.feed.push({
      id,
      attributes: {
        id, property_id: p.property, booking_id: `b-${p.code}`, ota_reservation_code: p.code, ota_name: p.ota ?? "Booking.com", status: p.status ?? "new",
        arrival_date: p.from, departure_date: p.to, amount: p.amount ?? "600.00", ota_commission: "90.00", currency: "USD", payment_collect: "property",
        inserted_at: p.at ?? new Date().toISOString().replace("Z", ""), notes: null,
        occupancy: { adults: 2, children: 1, infants: 0 }, customer: { name: "Ann", surname: "Lee", mail: `${p.code.toLowerCase()}@guest.test`, phone: "+100", country: "GB" },
        rooms: [{ room_type_id: "r", rate_plan_id: "p", checkin_date: p.from, checkout_date: p.to, amount: p.amount ?? "600.00", days: {} }],
        guarantee: { card_number: "411111******1111" }, ...p.extra,
      },
    });
    return id;
  }
}
