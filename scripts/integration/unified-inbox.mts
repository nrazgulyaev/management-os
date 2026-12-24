// Management unified inbox on a THROWAWAY local Postgres (after drizzle/0235_unified_inbox_state.sql).
// Needs STAY_LINK_KMS_SECRET (>=32 chars) in the env so a test org can store encrypted WhatsApp credentials.
// Merges 4 stores (messaging threads, concierge sessions, direct-booking messages, owner threads), state
// persistence (assign / close / snooze / read / note), replies through each channel's existing path with
// fetch stubbed, honest read-only when a channel is not connected, and org B attacking org A.
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { sql, check, done, makeOrg, loginAs, act, tag, ensureRoles } from "./_harness/world.mts";

const SECRET = process.env.STAY_LINK_KMS_SECRET ?? "";
if (SECRET.length < 32) throw new Error("set STAY_LINK_KMS_SECRET (>=32 chars) for this script");

const twilioCalls: Array<{ url: string; body: string }> = [];
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  if (String(url).startsWith("https://api.twilio.com/")) {
    twilioCalls.push({ url: String(url), body: String(init?.body ?? "") });
    return new Response(JSON.stringify({ sid: "SM" + randomUUID().replace(/-/g, "").slice(0, 30) }), { status: 201, headers: { "content-type": "application/json" } });
  }
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("InbA", "management");
const B = await makeOrg("InbB", "management");
const require = createRequire(import.meta.url);
const { encryptCredentials } = require("../../src/lib/channel-manager/credentials-crypto.ts");

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

async function seedOrg(w: typeof A, label: string) {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [project] = await tx`insert into projects (organization_id, slug, name, location) values (${w.orgId}, ${"ib" + label + tag}, 'P', 'Uluwatu') returning id`;
    const [villa] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${project.id}, ${"ibv" + label + tag}, 'V1', ${"Villa " + label}, ${randomUUID()}, 'ready') returning id`;
    const [guest] = await tx`insert into guests (full_name, organization_id) values (${"Guest " + label}, ${w.orgId}) returning id`;
    const [booking] = await tx`insert into bookings (organization_id, villa_id, guest_id, booking_code, status, check_in, check_out, nights, gross_amount)
      values (${w.orgId}, ${villa.id}, ${guest.id}, ${"BK" + label + tag}, 'confirmed', current_date, current_date + 3, 3, 100) returning id`;
    const [contact] = await tx`insert into contacts (organization_id, full_name, linked_guest_id) values (${w.orgId}, ${"Contact " + label}, ${guest.id}) returning id`;
    // WhatsApp thread, inbound 2h ago
    const [tWa] = await tx`insert into conversation_threads (organization_id, contact_id, channels_used, primary_channel, external_identifiers, status, unread_count, total_messages, last_message_at, last_inbound_at, subject)
      values (${w.orgId}, ${contact.id}, ${["whatsapp"]}, 'whatsapp', ${tx.json({ whatsapp: "+628111" + label.length })}, 'active', 1, 1, ${ago(120)}, ${ago(120)}, 'Airport pickup') returning id`;
    await tx`insert into conversation_messages (organization_id, thread_id, channel, direction, sender_external_id, sender_display_name, content_text, status, received_at)
      values (${w.orgId}, ${tWa.id}, 'whatsapp', 'inbound', '+628111', ${"Contact " + label}, 'Can you arrange an airport pickup?', 'received', ${ago(120)})`;
    // Email thread (channel NOT connected)
    const [tEm] = await tx`insert into conversation_threads (organization_id, contact_id, channels_used, primary_channel, external_identifiers, status, unread_count, total_messages, last_message_at, last_inbound_at, subject)
      values (${w.orgId}, ${contact.id}, ${["email"]}, 'email', ${tx.json({ email: "g@example.test" })}, 'active', 1, 1, ${ago(30)}, ${ago(30)}, 'Late check-out?') returning id`;
    await tx`insert into conversation_messages (organization_id, thread_id, channel, direction, sender_external_id, content_text, status, received_at)
      values (${w.orgId}, ${tEm.id}, 'email', 'inbound', 'g@example.test', 'May we check out at 2pm?', 'received', ${ago(30)})`;
    // archived thread: must not be listed
    const [tAr] = await tx`insert into conversation_threads (organization_id, channels_used, primary_channel, status, last_message_at, last_inbound_at)
      values (${w.orgId}, ${["whatsapp"]}, 'whatsapp', 'archived', ${ago(10)}, ${ago(10)}) returning id`;
    // Concierge session with an open handoff
    const [sess] = await tx`insert into guest_ai_concierge_sessions (guest_stay_token_id, booking_id, organization_id, last_message_at) values (${randomUUID()}, ${booking.id}, ${w.orgId}, ${ago(60)}) returning id`;
    await tx`insert into guest_ai_concierge_messages (session_id, organization_id, role, content, created_at) values (${sess.id}, ${w.orgId}, 'user', 'The AC is noisy', ${ago(70)})`;
    await tx`insert into guest_ai_concierge_messages (session_id, organization_id, role, content, model, created_at) values (${sess.id}, ${w.orgId}, 'assistant', 'I have notified the team.', 'claude', ${ago(69)})`;
    await tx`insert into guest_ai_handoffs (guest_ai_concierge_session_id, guest_stay_token_id, booking_id, organization_id, handoff_type, status, guest_summary)
      values (${sess.id}, ${randomUUID()}, ${booking.id}, ${w.orgId}, 'ask_human', 'created', 'AC noisy')`;
    // Direct-booking thread
    const [hold] = await tx`insert into direct_booking_holds (organization_id, hold_code, hold_token_hash, token_prefix, villa_id, check_in, check_out, nights, guest_count, currency, total_minor, average_nightly_minor, quote_snapshot_json, status, expires_at)
      values (${w.orgId}, ${"H" + label + tag}, ${randomUUID()}, 'abc', ${villa.id}, current_date, current_date + 2, 2, 2, 'USD', 10000, 5000, '{}'::jsonb, 'active', now() + interval '1 day') returning id`;
    const [req] = await tx`insert into direct_booking_requests (organization_id, request_code, hold_id, villa_id, guest_first_name, guest_last_name, guest_email, guest_count, status)
      values (${w.orgId}, ${"R" + label + tag}, ${hold.id}, ${villa.id}, 'Dana', ${"Direct" + label}, 'd@example.test', 2, 'submitted') returning id`;
    const [dir] = await tx`insert into direct_booking_guest_message_threads (organization_id, hold_id, request_id, status, staff_unread_count, last_guest_message_at, last_message_at)
      values (${w.orgId}, ${hold.id}, ${req.id}, 'open', 1, ${ago(15)}, ${ago(15)}) returning id`;
    await tx`insert into direct_booking_guest_messages (organization_id, thread_id, author_type, body, body_redacted, created_at) values (${w.orgId}, ${dir.id}, 'guest', 'Is early check-in possible?', 'Is early check-in possible?', ${ago(15)})`;
    // Owner thread
    const [owner] = await tx`insert into owners (organization_id, display_name, type) values (${w.orgId}, ${"Owner " + label}, 'individual') returning id`;
    const [ot] = await tx`insert into owner_threads (owner_id, organization_id, subject, kind, last_message_at, unread_count) values (${owner.id}, ${w.orgId}, 'Question about statement', 'general', ${ago(200)}, 1) returning id`;
    await tx`insert into owner_messages (thread_id, actor_kind, body, sent_at) values (${ot.id}, 'owner', 'Why is April lower?', ${ago(200)})`;
    return { villaId: villa.id as string, bookingId: booking.id as string, tWa: tWa.id as string, tEm: tEm.id as string, tAr: tAr.id as string, sess: sess.id as string, dir: dir.id as string, ot: ot.id as string };
  });
}
const sa = await seedOrg(A, "A");
const sb = await seedOrg(B, "B");

// A connects WhatsApp via the legacy per-tenant Twilio connection (encrypted, same envelope as the settings page)
const blob = encryptCredentials(JSON.stringify({ twilioAccountSid: "AC" + tag, twilioAuthToken: "tok" + tag, whatsappFromNumber: "whatsapp:+14155550000" }), SECRET);
await sql`insert into oauth_connections (organization_id, user_id, provider, access_token, is_active) values (${A.orgId}, ${A.userId}, 'twilio_whatsapp', ${JSON.stringify(blob)}, true)`;

const q = await import("../../src/features/inbox/inbox-queries");
const actions = await import("../../src/features/inbox/inbox-actions");
const ok = (r: { result?: unknown; error?: string }) => !r.error && (r.result as { ok?: boolean } | undefined)?.ok === true;
const errOf = (r: { result?: unknown; error?: string }) => r.error ?? (r.result as { error?: string } | undefined)?.error ?? "";
const ALL = ["thread", "concierge", "direct", "owner"] as const;

// ── Merge + scoping ──
const listA = await q.listInbox(A.orgId, ALL);
const idsA = new Set(listA.items.map((i) => i.id));
check("A list merges all four stores", [sa.tWa, sa.tEm, sa.sess, sa.dir, sa.ot].every((i) => idsA.has(i)), `n=${listA.items.length}`);
check("archived thread excluded", !idsA.has(sa.tAr));
check("org B rows never in A's list", ![sb.tWa, sb.tEm, sb.sess, sb.dir, sb.ot].some((i) => idsA.has(i)));
check("each channel badge", ["whatsapp", "email", "concierge", "direct_booking", "owner"].every((c) => listA.items.some((i) => i.channel === c)));
const wa = listA.items.find((i) => i.id === sa.tWa)!;
check("whatsapp thread linked to booking + villa through contact->guest", wa.bookingId === sa.bookingId && wa.villaId === sa.villaId && wa.personName === "Contact A", JSON.stringify([wa.bookingId, wa.villaName, wa.personName]));
const cc = listA.items.find((i) => i.id === sa.sess)!;
check("concierge: guest name + booking + villa, human requested", cc.personName === "Guest A" && cc.bookingId === sa.bookingId && cc.needsHuman === true && cc.awaitingReply === true);
const dd = listA.items.find((i) => i.id === sa.dir)!;
check("direct: guest name from request, villa linked", dd.personName === "Dana DirectA" && dd.villaId === sa.villaId);
const oo = listA.items.find((i) => i.id === sa.ot)!;
check("owner: owner name", oo.personName === "Owner A");
check("awaiting reply + SLA age on inbound-last threads", wa.awaitingReply && (wa.slaAgeMs ?? 0) > 100 * 60_000 && oo.awaitingReply);
check("sorted: oldest unanswered inbound first", listA.items[0].id === sa.ot, listA.items.map((i) => i.kind + ":" + Math.round((i.slaAgeMs ?? 0) / 60000)).join(","));
check("unread (native fallback) before anything is opened", wa.unread === true);
const listB = await q.listInbox(B.orgId, ALL);
check("B sees only its own five", listB.items.length === 5 && listB.items.every((i) => [sb.tWa, sb.tEm, sb.sess, sb.dir, sb.ot].includes(i.id)));

// ── Open + read marker ──
loginAs(A);
const open = await act(() => actions.loadConversationAction({ kind: "thread", id: sa.tWa }));
check("load thread returns merged timeline", ok(open) && (open.result as { detail: { timeline: unknown[] } }).detail.timeline.length === 1);
const stRow = (await sql`select * from inbox_conversation_state where organization_id = ${A.orgId} and source_id = ${sa.tWa}`)[0];
check("opening marks read (state row + native counter cleared)", !!stRow?.last_read_at && Number((await sql`select unread_count from conversation_threads where id = ${sa.tWa}`)[0].unread_count) === 0);
check("item now read", (await q.getInboxItem(A.orgId, "thread", sa.tWa))!.unread === false);
const detWa = (open.result as { detail: { reply: { canReply: boolean; via: string } } }).detail;
check("whatsapp reply available via WhatsApp (A connected Twilio)", detWa.reply.canReply && detWa.reply.via === "WhatsApp");
const openEm = await act(() => actions.loadConversationAction({ kind: "thread", id: sa.tEm }));
const emReply = (openEm.result as { detail: { reply: { canReply: boolean; note: string } } }).detail.reply;
check("email thread is read-only with an honest not-connected note", !emReply.canReply && /not connected/i.test(emReply.note), emReply.note);
const openCc = await act(() => actions.loadConversationAction({ kind: "concierge", id: sa.sess }));
const ccDetail = (openCc.result as { detail: { timeline: { from: string }[]; reply: { canReply: boolean }; bookingId: string } }).detail;
check("concierge timeline guest+ai, reply allowed, booking linked", ccDetail.timeline.map((t) => t.from).join() === "guest,ai" && ccDetail.reply.canReply && ccDetail.bookingId === sa.bookingId);

// ── Assign / status / note persist ──
const assign = await act(() => actions.assignConversationAction({ kind: "thread", id: sa.tWa, userId: A.userId }));
check("assign to staff persists", ok(assign) && (await sql`select assigned_to_user_id from inbox_conversation_state where organization_id = ${A.orgId} and source_id = ${sa.tWa}`)[0].assigned_to_user_id === A.userId);
check("list shows assignee", (await q.getInboxItem(A.orgId, "thread", sa.tWa))!.assignedToName === "InbA Admin");
const assignForeign = await act(() => actions.assignConversationAction({ kind: "thread", id: sa.tWa, userId: B.userId }));
check("assigning org B's user refused", !ok(assignForeign) && /not found/i.test(errOf(assignForeign)));
check("unassign works", ok(await act(() => actions.assignConversationAction({ kind: "thread", id: sa.tWa, userId: null }))));

const snooze = await act(() => actions.setConversationStatusAction({ kind: "thread", id: sa.tEm, status: "snoozed", snooze: "4h" }));
const snRow = (await sql`select status, snoozed_until from inbox_conversation_state where organization_id = ${A.orgId} and source_id = ${sa.tEm}`)[0];
check("snooze persists with future time", ok(snooze) && snRow.status === "snoozed" && new Date(snRow.snoozed_until).getTime() > Date.now() + 3 * 3600_000);
check("snoozed item hidden from open", (await q.getInboxItem(A.orgId, "thread", sa.tEm))!.status === "snoozed");
check("snooze without duration refused", !ok(await act(() => actions.setConversationStatusAction({ kind: "thread", id: sa.tEm, status: "snoozed" }))));
check("bad status refused", !ok(await act(() => actions.setConversationStatusAction({ kind: "thread", id: sa.tEm, status: "deleted" }))));
const close = await act(() => actions.setConversationStatusAction({ kind: "owner", id: sa.ot, status: "closed" }));
check("close persists", ok(close) && (await q.getInboxItem(A.orgId, "owner", sa.ot))!.status === "closed");
await sql`insert into owner_messages (thread_id, actor_kind, body, sent_at) values (${sa.ot}, 'owner', 'Any update?', now() + interval '1 second')`;
check("closed conversation re-opens on a new inbound message", (await q.getInboxItem(A.orgId, "owner", sa.ot))!.status === "open");
check("reopen works", ok(await act(() => actions.setConversationStatusAction({ kind: "thread", id: sa.tEm, status: "open" }))) && (await q.getInboxItem(A.orgId, "thread", sa.tEm))!.status === "open");

const noteR = await act(() => actions.addConversationNoteAction({ kind: "concierge", id: sa.sess, body: "Technician booked for 3pm" }));
check("internal note saved", ok(noteR) && Number((await sql`select count(*)::int n from inbox_conversation_notes where organization_id = ${A.orgId} and source_id = ${sa.sess}`)[0].n) === 1);
const tl = await q.loadTimeline(A.orgId, "concierge", sa.sess);
check("note appears in the merged timeline, never in the guest transcript", tl.some((e) => e.from === "note" && /Technician/.test(e.text)) &&
  Number((await sql`select count(*)::int n from guest_ai_concierge_messages where session_id = ${sa.sess} and content like '%Technician%'`)[0].n) === 0);
check("empty note refused", !ok(await act(() => actions.addConversationNoteAction({ kind: "concierge", id: sa.sess, body: "  " }))));
check("audit rows written", Number((await sql`select count(*)::int n from audit_events where organization_id = ${A.orgId} and action like 'inbox.%'`)[0].n) >= 5);

// ── Replies through existing paths ──
const r1 = await act(() => actions.replyToConversationAction({ kind: "thread", id: sa.tWa, text: "Of course, a driver will meet you at 9am." }));
check("thread reply sent", ok(r1), errOf(r1));
check("hit Twilio exactly once with the right recipient + body", twilioCalls.length === 1 && /To=whatsapp%3A%2B6281111/.test(twilioCalls[0].body) && /Body=Of\+course/.test(twilioCalls[0].body), twilioCalls[0]?.body.slice(0, 120));
const outMsg = (await sql`select * from conversation_messages where thread_id = ${sa.tWa} and direction = 'outbound'`)[0];
check("outbound row logged with staff sender, status sent", outMsg?.sender_user_id === A.userId && outMsg.status === "sent" && outMsg.organization_id === A.orgId);
check("thread rolled up", (await sql`select last_outbound_at from conversation_threads where id = ${sa.tWa}`)[0].last_outbound_at !== null);
check("answered: no longer awaiting reply", (await q.getInboxItem(A.orgId, "thread", sa.tWa))!.awaitingReply === false);
const rEm = await act(() => actions.replyToConversationAction({ kind: "thread", id: sa.tEm, text: "Yes, 2pm is fine." }));
check("email reply refused (channel not connected), nothing logged, no network", !ok(rEm) && /not connected/i.test(errOf(rEm)) && twilioCalls.length === 1 &&
  Number((await sql`select count(*)::int n from conversation_messages where thread_id = ${sa.tEm} and direction = 'outbound'`)[0].n) === 0, errOf(rEm));
const rCc = await act(() => actions.replyToConversationAction({ kind: "concierge", id: sa.sess, text: "A technician will visit at 3pm." }));
const ccMsg = (await sql`select * from guest_ai_concierge_messages where session_id = ${sa.sess} and model = 'staff' and role = 'assistant'`)[0];
check("the reply takes the chat over", Number((await sql`select count(*)::int n from guest_ai_concierge_messages where session_id = ${sa.sess} and model = 'staff' and role = 'system'`)[0].n) === 1);
check("concierge reply stored as staff message (existing path)", ok(rCc) && ccMsg?.content === "A technician will visit at 3pm." && ccMsg.tool_context_json?.staffUserId === A.userId, errOf(rCc));
const rDir = await act(() => actions.replyToConversationAction({ kind: "direct", id: sa.dir, text: "Early check-in at 12:00 is possible." }));
const dirMsg = (await sql`select * from direct_booking_guest_messages where thread_id = ${sa.dir} and author_type = 'staff'`)[0];
check("direct reply stored via existing service", ok(rDir) && dirMsg?.visibility === "guest_visible" && dirMsg.created_by_app_user_id === A.userId, errOf(rDir));
const rOwn = await act(() => actions.replyToConversationAction({ kind: "owner", id: sa.ot, text: "April had two maintenance charges." }));
check("owner reply stored via existing service", ok(rOwn) && Number((await sql`select count(*)::int n from owner_messages where thread_id = ${sa.ot} and actor_kind = 'mgmt_staff'`)[0].n) === 1, errOf(rOwn));
check("empty reply refused", !ok(await act(() => actions.replyToConversationAction({ kind: "thread", id: sa.tWa, text: "   " }))));

// ── Role gating: concierge role reads guest channels but not owner threads ──
const [cu] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${randomUUID()}, ${"cc-" + tag + "@example.test"}, 'Conc', ${A.orgId}) returning id, auth_user_id`;
await sql`insert into auth.users (id) values (${cu.auth_user_id}) on conflict do nothing`;
await sql`insert into user_roles (user_id, role_id) select ${cu.id}, id from roles where key = 'concierge'`;
(globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = { id: cu.auth_user_id, email: "cc-" + tag + "@example.test" };
const ownerAsConc = await act(() => actions.loadConversationAction({ kind: "owner", id: sa.ot }));
check("concierge role cannot open owner threads", !ok(ownerAsConc) && /role/i.test(errOf(ownerAsConc)), errOf(ownerAsConc));
const guestAsConc = await act(() => actions.loadConversationAction({ kind: "concierge", id: sa.sess }));
check("concierge role can open guest chats", ok(guestAsConc));

// ── Org B attacks org A ──
loginAs(B);
const atk = async (name: string, fn: () => Promise<unknown>, table?: () => Promise<number>) => {
  const before = table ? await table() : 0;
  const r = await act(fn as () => Promise<{ ok?: boolean }>);
  const after = table ? await table() : 0;
  check(`B attack refused: ${name}`, !ok(r as never) && after === before, errOf(r as never));
};
const cnt = (t: string, col = "organization_id") => async () => Number((await sql.unsafe(`select count(*)::int n from ${t}`))[0].n);
for (const [kind, id] of [["thread", sa.tWa], ["concierge", sa.sess], ["direct", sa.dir], ["owner", sa.ot]] as const) {
  await atk(`load ${kind}`, () => actions.loadConversationAction({ kind, id }));
  await atk(`assign ${kind}`, () => actions.assignConversationAction({ kind, id, userId: B.userId }), cnt("inbox_conversation_state"));
  await atk(`close ${kind}`, () => actions.setConversationStatusAction({ kind, id, status: "closed" }), cnt("inbox_conversation_state"));
  await atk(`note ${kind}`, () => actions.addConversationNoteAction({ kind, id, body: "x" }), cnt("inbox_conversation_notes"));
}
const beforeOut = Number((await sql`select count(*)::int n from conversation_messages where direction='outbound'`)[0].n);
const beforeCc = Number((await sql`select count(*)::int n from guest_ai_concierge_messages`)[0].n);
const beforeDir = Number((await sql`select count(*)::int n from direct_booking_guest_messages`)[0].n);
const beforeOwn = Number((await sql`select count(*)::int n from owner_messages`)[0].n);
for (const [kind, id] of [["thread", sa.tWa], ["concierge", sa.sess], ["direct", sa.dir], ["owner", sa.ot]] as const) {
  await atk(`reply ${kind}`, () => actions.replyToConversationAction({ kind, id, text: "hijack" }));
}
check("B attack: no message written anywhere, no network", twilioCalls.length === 1 &&
  Number((await sql`select count(*)::int n from conversation_messages where direction='outbound'`)[0].n) === beforeOut &&
  Number((await sql`select count(*)::int n from guest_ai_concierge_messages`)[0].n) === beforeCc &&
  Number((await sql`select count(*)::int n from direct_booking_guest_messages`)[0].n) === beforeDir &&
  Number((await sql`select count(*)::int n from owner_messages`)[0].n) === beforeOwn);
await atk("kind mismatch (A's thread id as concierge)", () => actions.loadConversationAction({ kind: "concierge", id: sa.tWa }));
await atk("garbage kind", () => actions.loadConversationAction({ kind: "../x", id: sa.tWa }));
await atk("garbage id", () => actions.loadConversationAction({ kind: "thread", id: "not-a-uuid" }));
check("A's state/notes untouched by B", (await sql`select count(*)::int n from inbox_conversation_state where organization_id = ${B.orgId}`)[0].n === 0);
// B legitimately works on its own conversation
const own = await act(() => actions.assignConversationAction({ kind: "thread", id: sb.tWa, userId: B.userId }));
check("B can manage its own conversation", ok(own));

await done();
