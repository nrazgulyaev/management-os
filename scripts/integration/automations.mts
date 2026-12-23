// Automations (event -> condition -> delay -> action) on a THROWAWAY local Postgres
// with an imitation of the delivery service: once, in time, never to the past.
import { sql, check, done, makeOrg, loginAs, fd, act, tag } from "./_harness/world.mts";
import { FakeChannex } from "./_harness/fake-channex.mts";

const fx = new FakeChannex();
fx.key = `automations-${tag}-key`;
fx.install();
const setup = await import("../../src/lib/channel-manager/delivery/setup");
const messages = await import("../../src/lib/channel-manager/delivery/messages");
const outgoing = await import("../../src/lib/messaging/outgoing");
const runner = await import("../../src/features/guest-journey/runner");
const actions = await import("../../src/features/guest-journey/automation-actions");
const oldActions = await import("../../src/features/guest-journey/actions");
const taskRules = await import("../../src/features/booking-automation/actions");
const pure = await import("../../src/features/guest-journey/rules-pure");
const tools = await import("../../src/features/workspace/tool-actions");

const DAY = 86_400_000;
const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * DAY).toISOString().slice(0, 10);
const bali = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);
const plus = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);

const A = await makeOrg("AUA", "management");
const B = await makeOrg("AUB", "management");
const cleaner = await makeOrg("AUC", "management", ["housekeeper"]);
loginAs(A);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const villa = async (org: string, code: string) => {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${code + "p" + tag}, ${code}, 'Uluwatu') returning id`;
  const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status, coordinates) values (${p.id}, (select id from asset_types limit 1), ${code}, ${code.toLowerCase() + tag}, ${code + " Villa"}, 2, 'ready', ${sql.json({ lat: -8.8, lng: 115.1 })}) returning id`;
  await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${org}, ${"RS" + code + tag}, ${"R" + code + tag}, 'villa', ${v.id}, 20000, 'USD', 'active')`;
  return v.id as string;
};
const v1 = await villa(A.orgId, "SEA");
const vB = await villa(B.orgId, "OTHER");
const actA = { organizationId: A.orgId, userId: A.userId };
await setup.saveAccount(actA, { apiKey: fx.key, environment: "staging", publicUrl: "https://app.example.test" });
await setup.linkVilla(actA, v1);
const [acc] = await sql`select id from channel_transport_accounts where organization_id = ${A.orgId}`;
const property = (await sql`select external_property_id as p from channel_villa_links where villa_id = ${v1}`)[0].p as string;
const [conn] = await sql`insert into channel_connections (organization_id, villa_id, channel, external_property_id, transport_account_id) values (${A.orgId}, ${v1}, 'airbnb', 'L1', ${acc.id}) returning id`;
await setup.setMessages(actA, v1, true);
await sql`update channel_villa_links set mode = 'live' where villa_id = ${v1}`;
await sql`insert into org_work_tools (organization_id, automations) values (${A.orgId}, true), (${B.orgId}, true)`;

const guest = async (org: string, name: string) => (await sql`insert into guests (organization_id, full_name) values (${org}, ${name}) returning id`)[0].id as string;
let n = 0;
/** A booking made now; with a platform conversation unless `talk` is false. */
const booking = async (from: number, to: number, opts: { name?: string; talk?: boolean; status?: string } = {}) => {
  const code = `HM${++n}`;
  const name = opts.name ?? "Ann Lee";
  const [b] = await sql`insert into bookings (organization_id, villa_id, guest_id, booking_code, status, check_in, check_out, nights, gross_amount, currency) values (${A.orgId}, ${v1}, ${await guest(A.orgId, name)}, ${code + tag}, ${opts.status ?? "confirmed"}, ${day(from)}, ${day(to)}, ${to - from}, 100, 'USD') returning id`;
  let thread = "";
  let ext = "";
  if (opts.talk !== false) {
    const [r] = await sql`insert into channel_reservations (organization_id, channel_connection_id, external_reservation_id, internal_booking_id, reservation_state, check_in, check_out, currency, raw_payload, reservation_created_at) values (${A.orgId}, ${conn.id}, ${code + tag}, ${b.id}, 'confirmed', ${day(from)}, ${day(to)}, 'USD', '{}'::jsonb, now()) returning id`;
    await sql`insert into channel_revisions (organization_id, account_id, external_revision_id, external_booking_id, channel_reservation_id, revised_at, state) values (${A.orgId}, ${acc.id}, ${"rev-" + code + tag}, ${"b-" + code}, ${r.id}, now(), 'applied')`;
    ext = fx.thread({ property, guest: name, booking: "b-" + code });
    fx.say(ext, "Hello");
    await messages.pullMessages(acc.id);
    thread = (await sql`select id from conversation_threads where external_thread_id = ${ext}`)[0].id;
  }
  return { id: b.id as string, code: code + tag, thread, ext };
};
const send = async () => {
  await sql`update conversation_messages set send_after = now() - interval '1 second' where status = 'scheduled'`;
  await outgoing.sendScheduled();
  await messages.dispatchReplies({ until: Date.now() + 10_000 });
};
const said = (ext: string) => fx.threads.get(ext)!.messages.filter((m) => m.attributes.sender === "property").map((m) => m.attributes.message as string);
const ruleRow = async (id: string) => (await sql`select * from guest_journey_rules where id = ${id}`)[0];
const runOf = async (rule: string, b: string) => (await sql`select * from guest_journey_runs where rule_id = ${rule} and booking_id = ${b}`)[0];
const outbound = (thread: string) => sql`select * from conversation_messages where thread_id = ${thread} and direction = 'outbound' order by created_at`;
const idOf = (r: { redirectTo?: string } | unknown) => (r as { redirectTo?: string }).redirectTo?.split("/").pop() ?? "";
const form = (o: Record<string, string>) => fd({ delayMode: "offset", direction: "after", value: "0", unit: "minutes", guest: "any", action: "send_message", ...o });
const save = async (o: Record<string, string>) => actions.saveAutomationAction(null, form(o));
const activate = async (id: string) => actions.activateAutomationAction(null, fd({ id, version: (await ruleRow(id)).updated_at.toISOString() }));
/** Switched on long ago, so that this test's events are after it. */
const switchOn = async (id: string) => {
  const r = await activate(id);
  await sql`update guest_journey_rules set activated_at = now() - interval '60 days' where id = ${id}`;
  return r;
};
const pause = (id: string) => oldActions.pauseGuestJourneyRuleAction(null, fd({ id }));
const preview = async (id: string, now?: Date) => {
  const { getGuestJourneyRule } = await import("../../src/features/guest-journey/services");
  return runner.previewAutomation(runner.toAutomationRule((await getGuestJourneyRule(id))!), now);
};

// ---- 1. drafts, who may, what is refused ----
await sql`insert into villa_listing_profiles (organization_id, villa_id, title, max_guests, check_in_from, check_out_until) values (${A.orgId}, ${v1}, 'Sea', 4, '15:00', '11:00')`;
const r1 = idOf(await actions.addRecipeAction(null, fd({ recipe: "arrival_info" })));
const r1again = await Promise.all([actions.addRecipeAction(null, fd({ recipe: "arrival_info" })), actions.addRecipeAction(null, fd({ recipe: "arrival_info" }))]);
check("1 a recipe is added once, as a draft", r1again.every((r) => idOf(r) === r1) && (await ruleRow(r1)).status === "draft");
check("1 the old resume button cannot switch a draft on", (await oldActions.resumeGuestJourneyRuleAction(null, fd({ id: r1 }))).ok === false && (await ruleRow(r1)).status === "draft");
check("1 nor can the old edit form change it", (await oldActions.updateGuestJourneyRuleAction(null, fd({ id: r1, triggerAnchor: "booking_created" }))).ok === false);
loginAs(B);
check("1 another company cannot switch it on", (await activate(r1)).ok === false);
check("1 nor change it", (await save({ id: r1, name: "Theirs", event: "booking_created", text: "x y" })).ok === false && (await ruleRow(r1)).name === "Arrival information");
check("1 nor use our villa", (await save({ name: "Theirs", event: "booking_created", text: "Hi", villaIds: v1 })).ok === false);
loginAs(cleaner);
check("1 a cleaner may not add rules", !!(await act(() => actions.addRecipeAction(null, fd({ recipe: "welcome" })))).error);
loginAs(A);
check("1 a password is never automatic", (await save({ name: "Wifi", event: "check_in", text: "The Wi-Fi password is coral" })).ok === false);
check("1 an unknown word is refused", (await save({ name: "Typo", event: "check_in", text: "Hi {guest}" })).ok === false);
check("1 nothing can happen before a booking is made", (await save({ name: "Early", event: "booking_created", direction: "before", value: "1", text: "Hi" })).ok === false);
check("1 someone else's villa is refused", (await save({ name: "Villa", event: "check_in", text: "Hi", villaIds: vB })).ok === false);

// ---- 2. preview, then the runner does exactly that ----
const b1 = await booking(5, 8);
const due1 = bali(day(4), "10:00");
const shown = (await preview(r1)).find((p) => p.bookingId === b1.id)!;
check("2 the preview shows time and text", shown.when === "will" && shown.result === "act" && shown.due.getTime() === due1.getTime() && /from 15:00/.test(shown.text ?? "") && /Hello Ann,/.test(shown.text ?? ""), JSON.stringify(shown));
check("2 the preview writes nothing", (await sql`select 1 from guest_journey_runs where rule_id = ${r1}`).length === 0 && (await outbound(b1.thread)).length === 0);
await runner.runAutomations(plus(due1, 1));
check("2 a draft does nothing", (await outbound(b1.thread)).length === 0);
check("2 a preview of an older text cannot switch on", (await actions.activateAutomationAction(null, fd({ id: r1, version: new Date(0).toISOString() }))).ok === false);
check("2 switched on from the preview", (await switchOn(r1)).ok && (await ruleRow(r1)).status === "active");
await runner.runAutomations(plus(due1, -1));
check("2 not before its time", (await outbound(b1.thread)).length === 0);
await Promise.all([runner.runAutomations(plus(due1, 1)), runner.runAutomations(plus(due1, 1)), runner.runAutomations(plus(due1, 2))]);
await runner.runAutomations(plus(due1, 3));
const m1 = await outbound(b1.thread);
check("2 parallel and repeated runs make one message", m1.length === 1 && m1[0].origin === "automation" && m1[0].content_text === shown.text && m1[0].status === "scheduled", `${m1.length}`);
await send();
await runner.runAutomations(plus(due1, 4));
check("2 it arrives once", said(b1.ext).length === 1 && said(b1.ext)[0] === shown.text && (await runOf(r1, b1.id)).status === "executed");
await pause(r1);

// ---- 3. a process that stopped half way ----
const r2 = idOf(await save({ name: "Note", event: "check_in", delayMode: "clock", direction: "before", value: "1", time: "10:00", text: "Note for {guest_first_name}" }));
await switchOn(r2);
const b2 = await booking(9, 11);
const due2 = bali(day(8), "10:00");
const claim = (rule: string, b: string, due: Date) => sql`insert into guest_journey_runs (booking_id, rule_id, scheduled_for, status, executed_at) values (${b}, ${rule}, ${due}, 'pending', now() - interval '20 minutes')`;
// The other bookings of this rule are not this test's business.
const mute = (rule: string, keep: string[]) => sql`insert into guest_journey_runs (booking_id, rule_id, status, skip_reason) select id, ${rule}, 'skipped', 'test' from bookings where organization_id = ${A.orgId} and id <> all(${keep}) on conflict do nothing`;
await mute(r2, [b2.id]);
await claim(r2, b2.id, due2);
await runner.runAutomations(plus(due2, 1));
check("3 claimed, nothing stored: it is sent after all, once", (await outbound(b2.thread)).length === 1 && (await runOf(r2, b2.id)).status === "executed");
await sql`update guest_journey_runs set status = 'pending', message_id = null, executed_at = now() - interval '20 minutes' where rule_id = ${r2} and booking_id = ${b2.id}`;
await sql`update conversation_messages set created_at = now() - interval '19 minutes' where thread_id = ${b2.thread} and direction = 'outbound'`;
await runner.runAutomations(plus(due2, 2));
check("3 stored but not noted: it is not written again", (await outbound(b2.thread)).length === 1 && (await runOf(r2, b2.id)).message_id !== null);

// ---- 4. pause and cancellation stop what has not left ----
await pause(r2);
check("4 pausing cancels the waiting message", (await outbound(b2.thread))[0].status === "cancelled" && (await runOf(r2, b2.id)).status === "skipped");
await send();
check("4 and it never leaves", said(b2.ext).length === 0);
const r3 = idOf(await save({ name: "Note 3", event: "check_in", delayMode: "clock", direction: "before", value: "1", time: "10:00", text: "See you soon" }));
const r3c = idOf(await save({ name: "Gone", event: "booking_cancelled", text: "Sorry to hear that, {guest_first_name}." }));
await switchOn(r3);
await switchOn(r3c);
const b3 = await booking(11, 13);
const due3 = bali(day(10), "10:00");
await mute(r3, [b3.id]);
await runner.runAutomations(plus(due3, 1));
await sql`update bookings set status = 'cancelled', updated_at = now() where id = ${b3.id}`;
await runner.runAutomations(new Date(Date.now() + 60_000));
const m3 = await outbound(b3.thread);
check("4 a cancellation stops the reminder and tells the other rule", m3.find((m) => m.content_text === "See you soon")?.status === "cancelled" && m3.some((m) => m.content_text === "Sorry to hear that, Ann."), JSON.stringify(m3.map((m) => [m.content_text, m.status])));
await send();
check("4 only the apology leaves", said(b3.ext).join("|") === "Sorry to hear that, Ann.");
await pause(r3); await pause(r3c);

// ---- 5. only after it was switched on; holes and silence ----
const old = await booking(3, 5, { name: "Old Guest" });
await sql`update bookings set created_at = now() - interval '1 hour' where id = ${old.id}`;
await sql`update channel_reservations set reservation_created_at = now() - interval '1 hour' where internal_booking_id = ${old.id}`;
const r4 = idOf(await save({ name: "Welcome", event: "booking_created", text: "Welcome {guest_first_name}" }));
await activate(r4);
await runner.runAutomations(new Date(Date.now() + 60_000));
check("5 a booking made before the rule was on gets nothing", (await outbound(old.thread)).length === 0 && !(await runOf(r4, old.id)));
await pause(r4);

const r5 = idOf(await save({ name: "Gate", event: "booking_created", text: "Your code is {booking_code}, check-in {check_in_time}" }));
await switchOn(r5);
await sql`update villa_listing_profiles set check_in_from = null where villa_id = ${v1}`;
const b5 = await booking(20, 22);
await mute(r5, [b5.id]);
const p5 = (await preview(r5)).find((p) => p.bookingId === b5.id)!;
await runner.runAutomations(new Date(Date.now() + 60_000));
const run5 = await runOf(r5, b5.id);
check("5 an unfilled word skips the run with the reason the preview gave", run5.status === "skipped" && run5.skip_reason === p5.reason && /check-in time/.test(run5.skip_reason) && (await outbound(b5.thread)).length === 0, `${run5.skip_reason} / ${p5.reason}`);
await sql`update villa_listing_profiles set check_in_from = '15:00' where villa_id = ${v1}`;
await pause(r5);

const r6 = idOf(await save({ name: "Hi", event: "booking_created", text: "Hi {guest_first_name}" }));
await switchOn(r6);
const b6 = await booking(22, 24, { talk: false });
await mute(r6, [b6.id]);
await runner.runAutomations(new Date(Date.now() + 60_000));
const w = await runOf(r6, b6.id);
check("5 with no conversation it waits, and says why", w.status === "pending" && /no conversation/.test(w.skip_reason));
await runner.runAutomations(new Date(Date.now() + 4 * 3600_000));
const g = await runOf(r6, b6.id);
check("5 then gives up with that reason", g.status === "skipped" && /no conversation/.test(g.skip_reason));
const b6b = await booking(24, 26);
await runner.runAutomations(new Date(Date.now() + 5 * 3600_000));
check("5 hours late, a message is not sent", /more than 3 hours/.test((await runOf(r6, b6b.id)).skip_reason) && (await outbound(b6b.thread)).length === 0);
await pause(r6);

// ---- 6. tasks and the team ----
const rt = idOf(await actions.addRecipeAction(null, fd({ recipe: "checkout_cleaning" })));
await save({ id: rt, name: "Cleaning", event: "check_out", action: "create_task", title: "Clean {villa_name}", category: "housekeeping", priority: "high", assigneeId: A.userId });
await switchOn(rt);
const b7 = await booking(30, 33, { talk: false });
const b8 = await booking(34, 36, { talk: false });
await mute(rt, [b7.id, b8.id]);
await sql`insert into operation_tasks (organization_id, task_code, villa_id, title, category, scheduled_for) values (${A.orgId}, ${"T" + tag}, ${v1}, 'Planned', 'housekeeping', ${day(36)})`;
const out7 = bali(day(33), "11:00");
await Promise.all([runner.runAutomations(plus(out7, 1)), runner.runAutomations(plus(out7, 1))]);
await runner.runAutomations(plus(out7, 2));
const tasks = await sql`select * from operation_tasks where booking_id = ${b7.id}`;
check("6 one task, for the villa, the person and the day", tasks.length === 1 && tasks[0].title === "Clean SEA Villa" && tasks[0].assigned_to === A.userId && tasks[0].priority === "high" && (await runOf(rt, b7.id)).task_id === tasks[0].id, `${tasks.length}`);
await runner.runAutomations(plus(bali(day(36), "11:00"), 1));
check("6 a task already planned that day is not doubled", /already exists/.test((await runOf(rt, b8.id)).skip_reason) && (await sql`select 1 from operation_tasks where booking_id = ${b8.id}`).length === 0);
await pause(rt);

const rn = idOf(await save({ name: "Team", event: "check_in", action: "notify_team", title: "{guest_name} arrives at {villa_name}" }));
await switchOn(rn);
const b9 = await booking(40, 42, { talk: false });
await mute(rn, [b9.id]);
const in9 = bali(day(40), "15:00");
await Promise.all([runner.runAutomations(plus(in9, 1)), runner.runAutomations(plus(in9, 1))]);
const notes = await sql`select * from notification_queue where organization_id = ${A.orgId} and dedupe_key like ${"automation:" + b9.id + "%"}`;
check("6 the team is told once per role", notes.length === 2 && notes[0].title === "Ann Lee arrives at SEA Villa");
await pause(rn);

// ---- 7. events that come from what people record ----
const b10 = await booking(-3, -1, { talk: false, status: "checked_out" });
await sql`insert into audit_events (actor_user_id, action, entity_type, entity_id, after) values (${A.userId}, 'booking.status.update', 'booking', ${b10.id}, ${sql.json({ status: "checked_in" })}), (${A.userId}, 'booking.status.update', 'booking', ${b10.id}, ${sql.json({ status: "checked_out" })})`;
await sql`insert into operation_tasks (organization_id, task_code, villa_id, booking_id, title, category, status, completed_at) values (${A.orgId}, ${"C" + tag}, ${v1}, ${b10.id}, 'Done', 'housekeeping', 'completed', now())`;
await sql`insert into guest_reviews (organization_id, villa_id, booking_id, source, rating, received_at) values (${A.orgId}, ${v1}, ${b10.id}, 'manual', 5, now())`;
const facts = (await (await import("../../src/features/guest-journey/services")).loadBookingFacts(A.orgId)).find((f) => f.id === b10.id)!;
for (const e of ["guest_arrived", "guest_checked_out", "cleaning_done", "review_received"] as const) check(`7 ${e} is read from stored rows`, pure.eventAt(e, facts) !== null);
check("7 another company's facts do not hold our bookings", (await (await import("../../src/features/guest-journey/services")).loadBookingFacts(B.orgId)).length === 0);

// ---- 8. switching off, other companies, old rules ----
const r8 = idOf(await save({ name: "Off", event: "booking_created", text: "Later {guest_first_name}" }));
await switchOn(r8);
const b11 = await booking(50, 52);
await mute(r8, [b11.id]);
loginAs(B);
await runner.runAutomations(new Date(Date.now() + 60_000));
check("8 another company's run does nothing for us", (await outbound(b11.thread)).length === 0);
loginAs(A);
await runner.runAutomations(new Date(Date.now() + 60_000));
await tools.setWorkToolAction({ tool: "automations", on: false });
await send();
check("8 the company switch stops what was waiting", (await outbound(b11.thread))[0]?.status === "cancelled" && said(b11.ext).length === 0);
const b12 = await booking(53, 55);
await runner.runAutomations(new Date(Date.now() + 60_000));
check("8 and nothing new happens while it is off", !(await runOf(r8, b12.id)) && (await ruleRow(r8)).status === "paused");

const [sr] = await sql`insert into guest_journey_rules (organization_id, rule_key, name, journey_stage, trigger_anchor, suggestion_type) values (${A.orgId}, ${"old" + tag}, 'Breakfast', 'pre_arrival', 'check_in', 'breakfast') returning id`;
await runner.ensureJourneyRunsForBooking(b12.id);
const sRun = await runOf(sr.id, b12.id);
check("8 an old suggestion rule keeps its old time", sRun?.scheduled_for.toISOString() === `${day(53)}T14:00:00.000Z`);
await runner.runDueGuestJourneyRules(100, new Date(sRun.scheduled_for.getTime() + 60_000));
check("8 and still makes its suggestion with automations off", (await runOf(sr.id, b12.id)).status === "executed" && (await sql`select 1 from guest_journey_suggestions where booking_id = ${b12.id}`).length === 1);

const [tr] = await sql`insert into booking_automation_rules (organization_id, rule_name, trigger_event, task_category, title_template) values (${A.orgId}, 'Own', 'booking_created', 'housekeeping', 'x') returning id`;
loginAs(B);
check("8 another company cannot pause a task rule", (await taskRules.setBookingAutomationRuleStatusAction(null, fd({ id: tr.id, on: "false" }))).ok === false);
loginAs(A);
check("8 the task rule is paused and resumed", (await taskRules.setBookingAutomationRuleStatusAction(null, fd({ id: tr.id, on: "false" }))).ok && (await sql`select status from booking_automation_rules where id = ${tr.id}`)[0].status === "paused" && (await taskRules.setBookingAutomationRuleStatusAction(null, fd({ id: tr.id, on: "true" }))).ok);
await done();
