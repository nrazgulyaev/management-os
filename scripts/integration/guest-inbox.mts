// The guest inbox behind its switch, on a THROWAWAY local Postgres with an imitation
// of the delivery service: platform conversations in the list, the pane's actions,
// permissions, another company, and a person taking a chat over from the AI.
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";
import { FakeChannex } from "./_harness/fake-channex.mts";

const fx = new FakeChannex();
fx.key = `test-key-${tag}-0123456789`; // a key belongs to one company, also across runs
fx.install();
const setup = await import("../../src/lib/channel-manager/delivery/setup");
const messages = await import("../../src/lib/channel-manager/delivery/messages");
const outgoing = await import("../../src/lib/messaging/outgoing");
const queries = await import("../../src/features/inbox/inbox-queries");
const inbox = await import("../../src/features/inbox/inbox-actions");
const guest = await import("../../src/features/inbox/guest-actions");
const gq = await import("../../src/features/inbox/guest-queries");
const { translate, mayHoldSecret } = await import("../../src/features/inbox/translate");
const delivery = await import("../../src/features/channels/delivery-actions");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const A = await makeOrg("GIA", "management");
const B = await makeOrg("GIB", "management");
const member = async (role: string) => {
  const w = await makeOrg("GIX" + role.slice(0, 4), "management", [role]);
  await sql`update app_users set organization_id = ${A.orgId} where id = ${w.userId}`;
  return { ...w, orgId: A.orgId };
};
const cleaner = await member("housekeeper");
const concierge = await member("concierge");
loginAs(A);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"gi" + tag}, 'Sea', 'Uluwatu') returning id`;
const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status, coordinates) values (${p.id}, (select id from asset_types limit 1), ${"S" + tag}, ${"s" + tag}, 'Sea Villa', 2, 'ready', ${sql.json({ lat: -8.8, lng: 115.1 })}) returning id`;
const v1 = v.id as string;
await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${A.orgId}, ${"RSGI" + tag}, ${"RGI" + tag}, 'villa', ${v1}, 20000, 'USD', 'active')`;
const actA = { organizationId: A.orgId, userId: A.userId };
const saved = await setup.saveAccount(actA, { apiKey: fx.key, environment: "staging", publicUrl: "https://app.example.test" });
if (!saved.ok) throw new Error(JSON.stringify(saved));
const linked = await setup.linkVilla(actA, v1);
if (!linked.ok) throw new Error(JSON.stringify(linked));
const [acc] = await sql`select id from channel_transport_accounts where organization_id = ${A.orgId}`;
const property = (await sql`select external_property_id as p from channel_villa_links where villa_id = ${v1}`)[0].p as string;

// ---- the switch ----
check("switched off, a director cannot switch villa messages on", (await delivery.setVillaMessagesAction({ villaId: v1, on: true })).ok === false);
await sql`insert into org_work_tools (organization_id, guest_inbox) values (${A.orgId}, true), (${B.orgId}, true) on conflict (organization_id) do update set guest_inbox = true`;
loginAs(concierge);
check("a concierge cannot switch villa messages", (await delivery.setVillaMessagesAction({ villaId: v1, on: true })).ok === false);
loginAs(A);
const onn = await delivery.setVillaMessagesAction({ villaId: v1, on: true });
check("a director switches villa messages on", onn.ok, JSON.stringify(onn));
await sql`update channel_villa_links set mode = 'live' where villa_id = ${v1}`;

const [g] = await sql`insert into guests (organization_id, full_name) values (${A.orgId}, 'Ann Lee') returning id`;
const [b] = await sql`insert into bookings (organization_id, villa_id, guest_id, booking_code, status, check_in, check_out, nights, adults, gross_amount, currency) values (${A.orgId}, ${v1}, ${g.id}, ${"HMI" + tag}, 'confirmed', ${day(0)}, ${day(3)}, 3, 2, 300, 'USD') returning id`;
await sql`insert into villa_listing_profiles (organization_id, villa_id, title, max_guests, check_in_from, check_out_until) values (${A.orgId}, ${v1}, 'Sea', 4, '15:00', '11:00')`;
await sql`insert into villa_wifi_credentials (villa_id, network_name, display_password) values (${v1}, 'SEA-GUEST', 'coralreef9')`;

const t1 = fx.thread({ property, guest: "Ann Lee" });
fx.say(t1, "The AC is not working in the bedroom");
await messages.pullMessages(acc.id);
fx.say(t1, "Booking inquiry received", "system");
await messages.pullMessages(acc.id);
const [c1] = await sql`select id from conversation_threads where external_thread_id = ${t1}`;
const tid = c1.id as string;

// ---- 1. the list ----
let item = (await queries.getInboxItem(A.orgId, "thread", tid))!;
check("1 the conversation shows its platform, guest and villa", item.channel === "airbnb" && item.personName === "Ann Lee" && item.title === "Ann Lee" && item.villaId === v1, JSON.stringify(item));
check("1 a platform notice is not the last word of the guest", /AC is not working/.test(item.lastMessagePreview ?? ""));
check("1 no booking is guessed", item.bookingId === null);
check("1 the list holds it", (await queries.listInbox(A.orgId, ["thread"])).items.some((i) => i.id === tid));
check("1 another company does not see it", (await queries.getInboxItem(B.orgId, "thread", tid)) === null);
let opened = await inbox.loadConversationAction({ kind: "thread", id: tid });
if (!opened.ok) throw new Error(opened.error);
const inbound = opened.detail.timeline.find((e) => e.from === "guest")!;
check("1 the notice is shown as a notice", opened.detail.timeline.some((e) => e.from === "system" && e.guest?.contentType === "system"));
check("1 it can be answered from here", opened.detail.reply.canReply && opened.detail.guest?.platform === true, JSON.stringify(opened.detail.reply));
check("1 open tasks and villa stand beside it", opened.detail.guest?.villaId === v1 && opened.detail.guest.canLink);
loginAs(B);
check("1 another company cannot open it", (await inbox.loadConversationAction({ kind: "thread", id: tid })).ok === false);
check("1 another company cannot write into it", (await guest.queueReplyAction({ threadId: tid, text: "Hi" })).ok === false);

// ---- 2. link a booking ----
check("2 another company cannot link", (await guest.linkBookingAction({ threadId: tid, bookingId: b.id })).ok === false);
loginAs(concierge);
const cands = await guest.listLinkCandidatesAction({ threadId: tid });
check("2 the villa's booking is offered", cands.ok && cands.bookings.some((x) => x.id === b.id), JSON.stringify(cands));
const [l1, l2] = await Promise.all([guest.linkBookingAction({ threadId: tid, bookingId: b.id }), guest.linkBookingAction({ threadId: tid, bookingId: b.id })]);
check("2 linked once, audited once", [l1, l2].filter((r) => r.ok).length === 1 && (await sql`select 1 from audit_events where action = 'inbox.link_booking' and organization_id = ${A.orgId}`).length === 1);
item = (await queries.getInboxItem(A.orgId, "thread", tid))!;
check("2 the list shows the booking", item.bookingId === b.id);
opened = await inbox.loadConversationAction({ kind: "thread", id: tid });
loginAs(cleaner);
{
  const { inboxAccess } = await import("../../src/features/inbox/inbox-access");
  check("role: a cleaner sees no guest conversations", !(await inboxAccess()).read.includes("thread"));
}
check("2 a cleaner cannot open it", !(await inbox.loadConversationAction({ kind: "thread", id: tid })).ok);
loginAs(concierge);
opened = await inbox.loadConversationAction({ kind: "thread", id: tid });
check("2 a concierge sees the dates, the guests and what is left to pay", opened.ok && opened.detail.guest?.booking?.adults === 2 && opened.detail.guest.booking.payment?.state === "due");
loginAs(A);
opened = await inbox.loadConversationAction({ kind: "thread", id: tid });
check("2 a director sees the payment state", opened.ok && opened.detail.guest?.booking?.payment?.state === "due", JSON.stringify(opened.ok && opened.detail.guest?.booking?.payment));

// ---- 3. send, later, cancel, retry ----
const sentOnPlatform = () => fx.threads.get(t1)!.messages.filter((m) => m.attributes.sender === "property").map((m) => m.attributes.message);
check("3 a text with a field in it never leaves", (await guest.queueReplyAction({ threadId: tid, text: "Hi {{villa}}" })).ok === false);
const q = await guest.queueReplyAction({ threadId: tid, text: "We are on our way" });
check("3 the reply is queued", q.ok && q.state === "queued", JSON.stringify(q));
await messages.dispatchReplies({ until: Date.now() + 10_000 });
check("3 it arrives on the platform", sentOnPlatform().filter((m) => m === "We are on our way").length === 1);
const old = await inbox.replyToConversationAction({ kind: "thread", id: tid, text: "Also from the old box" });
check("3 the plain reply action queues for platforms too", old.ok, JSON.stringify(old));
await messages.dispatchReplies({ until: Date.now() + 10_000 });
check("3 a past time is refused", (await guest.queueReplyAction({ threadId: tid, text: "x", sendAt: "2020-01-01T10:00" })).ok === false);
const at = new Date(Date.now() + 8 * 3600_000 + 2 * 3600_000).toISOString().slice(0, 16);
const s = await guest.queueReplyAction({ threadId: tid, text: "Good night", sendAt: at });
check("3 it waits for its Bali time", s.ok && s.state === "scheduled" && (await sql`select to_char(send_after at time zone 'Asia/Makassar', 'YYYY-MM-DD"T"HH24:MI') as at from conversation_messages where thread_id = ${tid} and status = 'scheduled'`)[0].at === at, JSON.stringify(s));
const waiting = (await sql`select id from conversation_messages where thread_id = ${tid} and status = 'scheduled'`)[0].id as string;
check("3 a waiting message is not the preview", !(await queries.getInboxItem(A.orgId, "thread", tid))!.lastMessagePreview?.includes("Good night"));
loginAs(B);
check("3 another company cannot cancel it", (await guest.cancelScheduledAction({ threadId: tid, messageId: waiting })).ok === false);
loginAs(A);
check("3 cancelled once", (await guest.cancelScheduledAction({ threadId: tid, messageId: waiting })).ok && !(await guest.cancelScheduledAction({ threadId: tid, messageId: waiting })).ok);
fx.messageRefusal = "contains a phone number";
await guest.queueReplyAction({ threadId: tid, text: "Call me" });
await messages.dispatchReplies({ until: Date.now() + 10_000 });
fx.messageRefusal = "";
opened = await inbox.loadConversationAction({ kind: "thread", id: tid });
const failed = opened.ok ? opened.detail.timeline.find((e) => e.deliveryStatus === "failed") : undefined;
check("3 a failure shows its reason", !!failed?.guest?.error, JSON.stringify(failed));
const again = await guest.retryMessageAction({ threadId: tid, messageId: failed!.id });
check("3 send again", again.ok, JSON.stringify(again));
await messages.dispatchReplies({ until: Date.now() + 10_000 });
check("3 now it arrived", sentOnPlatform().includes("Call me"), JSON.stringify(sentOnPlatform()));
await sql`update channel_villa_links set sending_stopped_at = now() where villa_id = ${v1}`;
opened = await inbox.loadConversationAction({ kind: "thread", id: tid });
check("3 with sending stopped the pane says why", opened.ok && !opened.detail.reply.canReply && /stopped/.test(opened.detail.reply.note ?? ""));
await sql`update channel_villa_links set sending_stopped_at = null where villa_id = ${v1}`;

// ---- 4. AI off, translation ----
const d = await guest.draftReplyAction({ threadId: tid });
check("4 without AI the draft says so plainly", d.ok === false && /not set up/.test(d.error), JSON.stringify(d));
const tr = await guest.translateMessageAction({ threadId: tid, messageId: inbound.id });
check("4 and so does translation", tr.ok === false && /not set up/.test(tr.error), JSON.stringify(tr));
let seen = "";
const echo = (out: string) => async (_s: string, user: string) => { seen += user; return { ok: true, text: JSON.stringify({ from: "en", text: out }) }; };
const good = await translate("Check-in is at 15:00", "id", { from: "us", knownSecrets: [], ask: echo("Check-in pukul 15:00") });
check("4 a faithful translation passes", good.ok && good.text === "Check-in pukul 15:00");
check("4 a changed time is refused", !(await translate("Check-in is at 15:00", "id", { from: "us", knownSecrets: [], ask: echo("Check-in pukul 14:00") })).ok);
seen = "";
check("4 a password never reaches the AI", !(await translate("The password is coralreef9", "id", { from: "us", knownSecrets: [], ask: echo("x") })).ok && !(await translate("coralreef9 is it", "en", { from: "guest", knownSecrets: await gq.knownSecrets(A.orgId, v1), ask: echo("x") })).ok && seen === "");
check("4 a question about the Wi-Fi is still translated", !mayHoldSecret("What is the wifi password?", "guest", ["coralreef9"]) && mayHoldSecret("the code is 4821", "guest", []));

// ---- 5. saved replies ----
loginAs(concierge);
check("5 an unknown field is not saved", !(await guest.saveSavedReplyAction({ name: "Bad", text: "Hi {{nickname}}" })).ok);
check("5 a reply is saved", (await guest.saveSavedReplyAction({ name: "Welcome " + tag, text: "Hi {{guest_first_name}}, {{villa}} is ready from {{check_in_time}}. {{booking_code}}" })).ok);
const list = await guest.listSavedRepliesAction({ threadId: tid });
const reply = list.ok ? list.replies.find((r) => r.name === "Welcome " + tag)! : undefined;
const filled = await guest.renderSavedReplyAction({ threadId: tid, templateId: reply!.id });
check("5 the fields are filled", filled.ok && filled.text === `Hi Ann, Sea Villa is ready from 15:00. HMI${tag}`, JSON.stringify(filled));
await sql`delete from villa_listing_profiles where villa_id = ${v1}`;
const hole = await guest.renderSavedReplyAction({ threadId: tid, templateId: reply!.id });
check("5 an unknown value blocks insertion", !hole.ok && /check-in time/.test(hole.error), JSON.stringify(hole));
loginAs(B);
check("5 another company cannot edit or archive it", !(await guest.saveSavedReplyAction({ templateId: reply!.id, name: "x", text: "y" })).ok && !(await guest.archiveSavedReplyAction({ templateId: reply!.id })).ok);
loginAs(A);
check("5 archived, gone from the list", (await guest.archiveSavedReplyAction({ templateId: reply!.id })).ok && !(await gq.listSavedReplies(A.orgId)).some((r) => r.id === reply!.id));

// ---- 6. task from a message ----
const [had] = await sql`insert into operation_tasks (organization_id, task_code, title, category, villa_id, status, assigned_to) values (${A.orgId}, ${"OPS-GI-" + tag}, 'AC bedroom', 'maintenance', ${v1}, 'open', ${cleaner.userId}) returning id`;
const prop = await guest.proposeTaskAction({ threadId: tid, messageId: inbound.id });
check("6 the proposal names villa, kind, urgency, assignee and the similar task", prop.ok && prop.proposal.category === "maintenance" && prop.proposal.priority === "high" && prop.proposal.villaId === v1 && prop.proposal.assigneeId === cleaner.userId && prop.proposal.similar.some((x) => x.id === had.id), JSON.stringify(prop));
const bad = await guest.createTaskFromMessageAction({ threadId: tid, messageId: inbound.id, title: "Fix AC", category: "maintenance", priority: "high", villaId: v1, assignedTo: B.userId });
check("6 a stranger cannot be assigned", !bad.ok);
const made = await act(() => guest.createTaskFromMessageAction({ threadId: tid, messageId: inbound.id, title: "Fix AC", category: "maintenance", priority: "high", villaId: v1 }));
const taskId = made.result?.ok ? made.result.taskId : "";
const [task] = await sql`select * from operation_tasks where id = ${taskId || null}`;
check("6 the task is created with a way back", !!task && task.organization_id === A.orgId && task.booking_id === b.id && task.internal_notes.includes(`thread:${tid}`), JSON.stringify(made));
check("6 the conversation keeps a note with the task", (await sql`select 1 from inbox_conversation_notes where source_id = ${tid} and body like ${"%" + taskId + "%"}`).length === 1);
loginAs(B);
check("6 another company cannot propose", !(await guest.proposeTaskAction({ threadId: tid, messageId: inbound.id })).ok);

// ---- 7. automatic answers ----
loginAs(concierge);
check("7 a concierge cannot change them", !(await guest.setAutoRepliesAction({ on: true })).ok && !(await guest.setVillaTopicAction({ villaId: v1, topic: "wifi", on: true })).ok);
loginAs(B);
check("7 another company cannot allow a topic for the villa", !(await guest.setVillaTopicAction({ villaId: v1, topic: "wifi", on: true })).ok);
loginAs(A);
check("7 topic allowed and switch on", (await guest.setVillaTopicAction({ villaId: v1, topic: "wifi", on: true })).ok && (await guest.setAutoRepliesAction({ on: true })).ok);
const [vt] = await gq.automaticAnswerVillas(A.orgId);
check("7 the table names the stored fact and what is missing, never the password", vt.topics.wifi.on && vt.topics.wifi.fact?.includes("SEA-GUEST") === true && vt.topics.times.fact === null && !JSON.stringify(vt).includes("coralreef9"), JSON.stringify(vt));
fx.say(t1, "What is the wifi password?");
await messages.pullMessages(acc.id);
const journal = await gq.autoReplyJournal(A.orgId);
check("7 the journal shows the decision without secrets", journal.length === 1 && journal[0].threadId === tid && !JSON.stringify(journal).includes("coralreef9"), JSON.stringify(journal));
check("7 another company has an empty journal", (await gq.autoReplyJournal(B.orgId)).length === 0);
check("7 the team language is kept", (await guest.setTeamLanguageAction({ language: "id" })).ok && (await gq.teamLanguage(A.orgId)) === "id" && !(await guest.setTeamLanguageAction({ language: "xx" })).ok);

// ---- 8. switched off ----
await sql`update org_work_tools set guest_inbox = false where organization_id = ${A.orgId}`;
opened = await inbox.loadConversationAction({ kind: "thread", id: tid });
check("8 switched off, the pane is the old one and platforms are read-only", opened.ok && opened.detail.guest === null && !opened.detail.reply.canReply && /read-only/.test(opened.detail.reply.note ?? ""));
check("8 and nothing new can be done", !(await guest.queueReplyAction({ threadId: tid, text: "Hi" })).ok && !(await inbox.replyToConversationAction({ kind: "thread", id: tid, text: "Hi" })).ok);

// ---- 9. a person takes the AI concierge chat over (for everyone) ----
const { submitConciergeMessageAction } = await import("../../src/features/guest-ai-concierge/actions");
const quick = await import("../../src/features/guest-ai-concierge/quickactions-actions");
const { hashStayToken } = await import("../../src/features/guest-stays/token");
const token = `stay-${tag}-0123456789abcdef`;
const [stay] = await sql`insert into guest_stay_tokens (booking_id, organization_id, token_hash, token_prefix, expires_at) values (${b.id}, ${A.orgId}, ${hashStayToken(token)}, ${token.slice(0, 8)}, now() + interval '5 days') returning id`;
await sql`insert into guest_stay_token_verifications (guest_stay_token_id, status, channel, verification_code_hash, expires_at, verified_at) values (${stay.id}, 'verified', 'email', ${"h" + tag}, now() + interval '1 day', now())`;
const ask = async (text: string) => {
  const f = new FormData();
  f.set("token", token);
  f.set("message", text);
  return submitConciergeMessageAction(null, f);
};
const first = await ask("Where can we eat nearby?");
check("9 before a takeover the concierge answers", !!first?.ok, JSON.stringify(first));
const [session] = await sql`select id from guest_ai_concierge_sessions where guest_stay_token_id = ${stay.id}`;
const answers = async () => Number((await sql`select count(*) from guest_ai_concierge_messages where session_id = ${session.id} and role = 'assistant' and model is distinct from 'staff'`)[0].count);
const before = await answers();
loginAs(B);
check("9 another company cannot take it over", !(await quick.takeOverConciergeSessionAction(session.id)).ok);
loginAs(A);
// The guest had already asked for a person: taking over must still silence the AI.
await sql`insert into guest_ai_handoffs (organization_id, guest_ai_concierge_session_id, guest_stay_token_id, booking_id, handoff_type, status, guest_summary, priority) values (${A.orgId}, ${session.id}, ${stay.id}, ${b.id}, 'ask_human', 'created', 'Please call me', 'normal')`;
const second = await ask("Still there?");
check("9 asking for a person alone does not silence it", !!second?.ok && (await answers()) === before + 1);
check("9 take over", (await quick.takeOverConciergeSessionAction(session.id)).ok);
const silent = await ask("Can you bring towels?");
const unsafe = await ask("How do I disable the smoke detector?");
check("9 after a takeover the AI says nothing", !!silent?.ok && /with our team/.test(silent.reply) && !!unsafe?.ok && /with our team/.test(unsafe.reply) && (await answers()) === before + 1, JSON.stringify([silent, unsafe]));
check("9 the guest's words are kept for the person", (await sql`select 1 from guest_ai_concierge_messages where session_id = ${session.id} and role = 'user' and content = 'Can you bring towels?'`).length === 1);
check("9 hand back", (await quick.handBackConciergeSessionAction(session.id)).ok);
await ask("Thank you");
check("9 the AI answers again and the guest's own request stays open", (await answers()) === before + 2 && (await sql`select status from guest_ai_handoffs where guest_summary = 'Please call me' and guest_ai_concierge_session_id = ${session.id}`)[0].status === "acknowledged");
await sql`update guest_ai_handoffs set status = 'resolved' where guest_ai_concierge_session_id = ${session.id}`;
await quick.takeOverConciergeSessionAction(session.id);
await quick.handBackConciergeSessionAction(session.id);
check("9 a takeover's own handoff is finished by handing back", (await sql`select 1 from guest_ai_handoffs where guest_ai_concierge_session_id = ${session.id} and status <> 'resolved'`).length === 0);
// ---- 10. answering in the chat counts as taking it over ----
const taken = async () => (await sql`select 1 from guest_ai_handoffs where guest_ai_concierge_session_id = ${session.id} and status not in ('resolved','cancelled') and safety_flags ->> 'takeover' = 'true'`).length;
const notes = async () => Number((await sql`select count(*) from guest_ai_concierge_messages where session_id = ${session.id} and role = 'system' and content like '%has taken over%'`)[0].count);
const notesBefore = await notes();
// the guest's messages above are aged so the per-minute limit does not answer instead
await sql`update guest_ai_concierge_messages set created_at = created_at - interval '2 hours' where session_id = ${session.id}`;
loginAs(B);
check("10 another company cannot reply into it or take it", !(await inbox.replyToConversationAction({ kind: "concierge", id: session.id, text: "Hi" })).ok && (await taken()) === 0);
loginAs(concierge);
check("10 a reply from the inbox takes the chat over", (await inbox.replyToConversationAction({ kind: "concierge", id: session.id, text: "I will bring them" })).ok && (await taken()) === 1 && (await notes()) === notesBefore + 1);
const held = await answers();
const quiet = await ask("Great, thank you");
check("10 and the AI says nothing after it", !!quiet?.ok && /with our team/.test(quiet.reply) && (await answers()) === held, JSON.stringify(quiet));
check("10 a second reply takes it over once", (await inbox.replyToConversationAction({ kind: "concierge", id: session.id, text: "On my way" })).ok && (await taken()) === 1 && (await notes()) === notesBefore + 1);
loginAs(A);
check("10 handed back, the AI answers again", (await quick.handBackConciergeSessionAction(session.id)).ok && !!(await ask("One more question"))?.ok && (await answers()) === held + 1);
await done();
