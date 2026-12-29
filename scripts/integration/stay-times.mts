// Asking guests for the arrival and departure time, on a THROWAWAY local Postgres with an
// imitation of the delivery service and of the AI: once, only while switched on, and an
// answer goes to the right booking, the concierge and nowhere else.
import { sql, check, done, makeOrg, loginAs, fd, tag } from "./_harness/world.mts";
import { FakeChannex } from "./_harness/fake-channex.mts";

const fx = new FakeChannex();
fx.key = `stay-times-${tag}-key`;
fx.install();
const setup = await import("../../src/lib/channel-manager/delivery/setup");
const messages = await import("../../src/lib/channel-manager/delivery/messages");
const outgoing = await import("../../src/lib/messaging/outgoing");
const runner = await import("../../src/features/guest-journey/runner");
const automations = await import("../../src/features/guest-journey/automation-actions");
const { askStayTime } = await import("../../src/features/stay-times/ask");
const reader = await import("../../src/features/stay-times/read-answers");
const store = await import("../../src/features/stay-times/store");
const { stayTimeViews, openCars } = await import("../../src/features/stay-times/view");
const { baliClock } = await import("../../src/features/stay-times/stay-times-pure");

type Ask = typeof import("../../src/features/guest-ai-concierge/provider").callGuestConcierge;
let answer: unknown = {};
let asked = 0;
const ai: Ask = async () => {
  asked++;
  return { ok: true, text: typeof answer === "string" ? answer : JSON.stringify(answer) } as Awaited<ReturnType<Ask>>;
};
const NOTHING = { arrival: null, departure: null, requests: [] };

const DAY = 86_400_000;
const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * DAY).toISOString().slice(0, 10);
const bali = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);

const A = await makeOrg("STA", "management");
const B = await makeOrg("STB", "management");
loginAs(A);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"st" + tag}, 'ST', 'Uluwatu') returning id`;
const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), 'SEA', ${"sea" + tag}, 'Sea Villa', 2, 'ready') returning id`;
await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${A.orgId}, ${"RS" + tag}, ${"R" + tag}, 'villa', ${v.id}, 20000, 'USD', 'active')`;
await sql`insert into villa_listing_profiles (organization_id, villa_id, title, max_guests, check_in_from, check_out_until) values (${A.orgId}, ${v.id}, 'Sea', 4, '15:00', '11:00')`;
await sql`insert into org_work_tools (organization_id, automations) values (${A.orgId}, true)`;
const actor = { organizationId: A.orgId, userId: A.userId };
await setup.saveAccount(actor, { apiKey: fx.key, environment: "staging", publicUrl: "https://app.example.test" });
await setup.linkVilla(actor, v.id);
const [acc] = await sql`select id from channel_transport_accounts where organization_id = ${A.orgId}`;
const property = (await sql`select external_property_id as p from channel_villa_links where villa_id = ${v.id}`)[0].p as string;
const [conn] = await sql`insert into channel_connections (organization_id, villa_id, channel, external_property_id, transport_account_id) values (${A.orgId}, ${v.id}, 'airbnb', 'L1', ${acc.id}) returning id`;
await setup.setMessages(actor, v.id, true);
await sql`update channel_villa_links set mode = 'live' where villa_id = ${v.id}`;

let n = 0;
const booking = async (from: number, to: number, opts: { talk?: boolean; page?: boolean; status?: string } = {}) => {
  const code = `HM${++n}`;
  const [g] = await sql`insert into guests (organization_id, full_name) values (${A.orgId}, 'Ann Lee') returning id`;
  const [b] = await sql`insert into bookings (organization_id, villa_id, guest_id, booking_code, status, check_in, check_out, nights, gross_amount, currency, created_at) values (${A.orgId}, ${v.id}, ${g.id}, ${code + tag}, ${opts.status ?? "confirmed"}, ${day(from)}, ${day(to)}, ${to - from}, 100, 'USD', now() - interval '20 days') returning id`;
  let thread = "";
  let ext = "";
  if (opts.talk !== false) {
    const [r] = await sql`insert into channel_reservations (organization_id, channel_connection_id, external_reservation_id, internal_booking_id, reservation_state, check_in, check_out, currency, raw_payload, reservation_created_at) values (${A.orgId}, ${conn.id}, ${code + tag}, ${b.id}, 'confirmed', ${day(from)}, ${day(to)}, 'USD', '{}'::jsonb, now() - interval '20 days') returning id`;
    await sql`insert into channel_revisions (organization_id, account_id, external_revision_id, external_booking_id, channel_reservation_id, revised_at, state) values (${A.orgId}, ${acc.id}, ${"rev-" + code + tag}, ${"b-" + code}, ${r.id}, now(), 'applied')`;
    ext = fx.thread({ property, guest: "Ann Lee", booking: "b-" + code });
    fx.say(ext, "Hello");
    await messages.pullMessages(acc.id);
    thread = (await sql`select id from conversation_threads where external_thread_id = ${ext}`)[0].id;
  }
  let token = "";
  if (opts.page) {
    token = (await sql`insert into guest_stay_tokens (organization_id, booking_id, token_hash, token_prefix, status, expires_at) values (${A.orgId}, ${b.id}, ${"h" + code + tag}, ${(code + tag).slice(0, 8)}, 'active', now() + interval '20 days') returning id`)[0].id;
  }
  return { id: b.id as string, thread, ext, token };
};
const send = async () => {
  await sql`update conversation_messages set send_after = now() - interval '1 second' where status = 'scheduled'`;
  await outgoing.sendScheduled();
  await messages.dispatchReplies({ until: Date.now() + 10_000 });
};
const said = (ext: string) => fx.threads.get(ext)!.messages.filter((m) => m.attributes.sender === "property").map((m) => m.attributes.message as string);
/** The guest writes and the reader runs. */
const guestSays = async (thread: string, text: string) =>
  (await sql`insert into conversation_messages (organization_id, thread_id, direction, channel, content_type, content_text, status, received_at)
             select organization_id, id, 'inbound', primary_channel, 'text', ${text}, 'delivered', now() from conversation_threads where id = ${thread} returning id`)[0].id as string;
const times = async (id: string) => (await store.loadStayTimes(A.orgId, [id]))[id];
const requestsOf = (id: string) => sql`select * from service_requests where booking_id = ${id}`;

// ---- 1. a person asks ----
const b1 = await booking(1, 4);
const twice = await Promise.all([askStayTime(A.orgId, b1.id, "arrival", A.userId), askStayTime(A.orgId, b1.id, "arrival", A.userId)]);
check("1 two presses make one question", twice.filter((r) => r.ok).length === 1, JSON.stringify(twice));
await send();
check("1 the guest gets it once, with the villa's hour", said(b1.ext).length === 1 && /15:00/.test(said(b1.ext)[0]), said(b1.ext)[0]);
check("1 the page says it was asked", (await stayTimeViews(A.orgId, [{ id: b1.id, side: "arrival", date: day(1), mayAsk: true }]))[b1.id]?.text === "asked, no answer yet");
check("1 another company cannot ask", (await askStayTime(B.orgId, b1.id, "departure", B.userId)).ok === false);

// ---- 2. the answer ----
answer = { arrival: { time: "13:00", next_day: false, quote: "around 1pm" }, departure: null, requests: [{ type: "transfer", quote: "a taxi please" }] };
await guestSays(b1.thread, "We come around 1pm, and a taxi please");
asked = 0;
const both = await Promise.all([reader.readStayTimeAnswers(ai), reader.readStayTimeAnswers(ai)]);
check("2 two workers read it once", asked === 1 && both[0].read + both[1].read === 1, `asked ${asked}`);
check("2 the hour is on the booking in Bali time", baliClock((await times(b1.id)).arrival.at!) === "13:00" && (await times(b1.id)).arrival.words === "around 1pm");
const r1 = await requestsOf(b1.id);
check("2 the car is a new request for the concierge", r1.length === 1 && r1[0].request_type === "transfer" && r1[0].status === "new" && r1[0].message.includes("a taxi please"));
check("2 the concierge is told", (await sql`select 1 from notification_queue where payload->>'requestCode' = ${r1[0].request_code}`).length === 2);
check("2 departures show the car", (await openCars(A.orgId, [b1.id])).has(b1.id) && !(await openCars(B.orgId, [b1.id])).has(b1.id));
await send();
check("2 a colleague asked, so a colleague answers", said(b1.ext).length === 1);
await guestSays(b1.thread, "a taxi please, around 1pm");
await reader.readStayTimeAnswers(ai);
check("2 the same wish twice is one request", (await requestsOf(b1.id)).length === 1);
answer = { ...NOTHING, arrival: { time: "16:30", quote: "16:30" } };
await guestSays(b1.thread, "Sorry, our flight moved, 16:30");
await reader.readStayTimeAnswers(ai);
check("2 what was said last counts", baliClock((await times(b1.id)).arrival.at!) === "16:30");
answer = { ...NOTHING, arrival: { time: "12:00", quote: "12:00" } };
await guestSays(b1.thread, "and what about 5pm?");
await reader.readStayTimeAnswers(ai);
check("2 an hour the guest did not write is thrown away", baliClock((await times(b1.id)).arrival.at!) === "16:30");
check("2 a known time is not asked again", (await askStayTime(A.orgId, b1.id, "arrival", A.userId)).ok === false);

// ---- 3. guests nobody asked ----
const b3 = await booking(2, 5);
answer = { ...NOTHING, arrival: { time: "14:00", quote: "14:00" }, requests: [{ type: "transfer", quote: "a car" }] };
await guestSays(b3.thread, "We arrive at 14:00 and want a car");
asked = 0;
await reader.readStayTimeAnswers(ai);
check("3 not read while the switch is off", asked === 0 && (await times(b3.id)).arrival.at === null);
await sql`insert into org_messaging_settings (organization_id, read_stay_times) values (${A.orgId}, true) on conflict (organization_id) do update set read_stay_times = true`;
await reader.readStayTimeAnswers(ai);
check("3 read once it is on", (await times(b3.id)).arrival.at !== null);
check("3 but nothing is ordered and nobody is written to", (await requestsOf(b3.id)).length === 0 && said(b3.ext).length === 0);
await guestSays(b3.thread, "Thank you!");
asked = 0;
await reader.readStayTimeAnswers(ai);
check("3 a message without an hour costs nothing", asked === 0);
const m3 = await guestSays(b3.thread, "we come at 15:00");
answer = "I am sorry";
await reader.readStayTimeAnswers(ai);
check("3 without a usable answer it is tried again", (await sql`select stay_time_read_at from conversation_messages where id = ${m3}`)[0].stay_time_read_at === null);
await sql`update conversation_messages set stay_time_read_at = now() where id = ${m3}`;
await sql`update org_messaging_settings set read_stay_times = false where organization_id = ${A.orgId}`;

// ---- 4. the automation ----
const added = (await automations.addRecipeAction(null, fd({ recipe: "ask_departure" }))) as { redirectTo?: string };
const rule = added.redirectTo!.split("/").pop()!;
const row = async () => (await sql`select * from guest_journey_rules where id = ${rule}`)[0];
const b4 = await booking(-2, 1, { status: "checked_in" });
const b5 = await booking(-2, 1, { status: "checked_in", talk: false, page: true });
const b6 = await booking(-2, 1, { status: "checked_in", talk: false });
await store.recordToldTime(A.orgId, b1.id, "departure", bali(day(4), "09:00"), null, null);
const due = bali(day(0), "16:05");
await runner.runAutomations(due);
check("4 a draft asks nobody", (await row()).status === "draft" && (await times(b4.id)).departure.askedAt === null);
await automations.activateAutomationAction(null, fd({ id: rule, version: (await row()).updated_at.toISOString() }));
await sql`update guest_journey_rules set activated_at = now() - interval '60 days' where id = ${rule}`;
await Promise.all([runner.runAutomations(due), runner.runAutomations(due)]);
await runner.runAutomations(due);
await send();
check("4 one question about the time and a car", said(b4.ext).length === 1 && /car/i.test(said(b4.ext)[0]) && /11:00/.test(said(b4.ext)[0]), said(b4.ext).join(" | "));
const chat = (id: string) => sql`select m.* from guest_ai_concierge_messages m join guest_ai_concierge_sessions s on s.id = m.session_id where s.booking_id = ${id} order by m.created_at`;
const c5 = await chat(b5.id);
check("4 without a conversation it is in the guest page's concierge chat, once", c5.length === 1 && c5[0].role === "assistant" && /car/i.test(c5[0].content));
check("4 a guest with neither is left alone", (await times(b6.id)).departure.askedAt === null && !(await times(b6.id)).canWrite);
answer = { ...NOTHING, departure: { time: "10:30", quote: "10:30" }, requests: [{ type: "transfer", quote: "yes please" }] };
await guestSays(b4.thread, "10:30, and yes please for the car");
await reader.readStayTimeAnswers(ai);
await send();
check("4 the answer is thanked once and promises no price", said(b4.ext).length === 2 && /10:30/.test(said(b4.ext)[1]) && /will confirm/.test(said(b4.ext)[1]), said(b4.ext)[1]);
check("4 and the car knows the hour", baliClock((await requestsOf(b4.id))[0].preferred_time.toISOString()) === "10:30");
await reader.readStayTimeAnswers(ai);
await send();
check("4 our own thank-you starts nothing", said(b4.ext).length === 2);

// ---- 5. the concierge chat ----
answer = { ...NOTHING, departure: { time: "09:15", quote: "9:15" }, requests: [{ type: "transfer", quote: "taxi please" }] };
const reply = await reader.answerInConciergeChat(A.orgId, b5.id, [{ role: "assistant", content: c5[0].content }], "9:15, taxi please", ai);
check("5 the chat notes the time and the car at once", /09:15/.test(reply ?? "") && baliClock((await times(b5.id)).departure.at!) === "09:15" && (await requestsOf(b5.id)).length === 1, reply ?? "null");
answer = NOTHING;
check("5 anything else goes to the concierge", (await reader.answerInConciergeChat(A.orgId, b5.id, [], "Where is the beach", ai)) === null);
asked = 0;
check("5 a guest nobody asked is not read", (await reader.answerInConciergeChat(A.orgId, b6.id, [], "at 10", ai)) === null && asked === 0);
check("5 nor through another company", (await reader.answerInConciergeChat(B.orgId, b5.id, [], "at 10", ai)) === null);

// ---- 6. the online check-in ----
const b7 = await booking(3, 6, { talk: false, page: true });
await store.recordChosenArrival(A.orgId, b7.id, day(3), "17:00");
await store.recordChosenArrival(A.orgId, b7.id, day(3), "17:00");
await store.recordChosenArrival(A.orgId, b7.id, day(3), "not sure");
check("6 a chosen time is kept once", (await sql`select 1 from booking_stay_events where booking_id = ${b7.id}`).length === 1 && baliClock((await times(b7.id)).arrival.at!) === "17:00");
await done();
