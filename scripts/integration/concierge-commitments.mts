// Concierge commitments on a THROWAWAY local Postgres (after drizzle/0226_concierge_commitments.sql):
// staff promises are extracted from OUTBOUND staff messages only (heuristic path, no AI key), idempotent
// re-runs, due parsing in Asia/Makassar, mark done / dismiss / reopen, the attention inbox shows overdue
// open commitments, and org B attacking org A.
// Run: see docs in the wave-8 brief (env -i ... DATABASE_URL=postgres://postgres@localhost:54329/t_w8b).
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("CmtA", "management");
const B = await makeOrg("CmtB", "management");

const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [project] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"cm" + tag}, 'P', 'Uluwatu') returning id`;
  const [villa] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${project.id}, ${"cmv" + tag}, 'V1', 'Villa 1', ${randomUUID()}, 'ready') returning id`;
  const [booking] = await tx`insert into bookings (organization_id, villa_id, booking_code, check_in, check_out, nights, gross_amount) values (${A.orgId}, ${villa.id}, ${"BK" + tag}, current_date, current_date + 3, 3, 100) returning id`;
  const mkSession = async (org: string, bookingId: string | null) =>
    (await tx`insert into guest_ai_concierge_sessions (guest_stay_token_id, booking_id, organization_id) values (${randomUUID()}, ${bookingId}, ${org}) returning id`)[0].id as string;
  const sA = await mkSession(A.orgId, booking.id);
  const sB = await mkSession(B.orgId, null);
  // a booking of org B, to prove a foreign booking id never gets linked
  const [projB] = await tx`insert into projects (organization_id, slug, name, location) values (${B.orgId}, ${"cmb" + tag}, 'PB', 'Ubud') returning id`;
  const [villaB] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${projB.id}, ${"cmvb" + tag}, 'VB', 'Villa B', ${randomUUID()}, 'ready') returning id`;
  const [bookingB] = await tx`insert into bookings (organization_id, villa_id, booking_code, check_in, check_out, nights, gross_amount) values (${B.orgId}, ${villaB.id}, ${"BB" + tag}, current_date, current_date + 2, 2, 50) returning id`;
  const msg = async (session: string, org: string, role: string, model: string | null, content: string, createdAt: string, staff: string | null) =>
    (await tx`insert into guest_ai_concierge_messages (session_id, organization_id, role, content, model, tool_context_json, created_at)
              values (${session}, ${org}, ${role}, ${content}, ${model}, ${staff ? tx.json({ author: "staff", staffUserId: staff }) : null}, ${createdAt}::timestamptz) returning id`)[0].id as string;
  // staff promises, 3 hours ago -> due times computed relative to that
  const ago = new Date(Date.now() - 3 * 3600_000).toISOString();
  const m1 = await msg(sA, A.orgId, "assistant", "staff", "Of course! We'll send a driver at 9am. I'll fix the AC tomorrow.", ago, A.userId);
  const mNone = await msg(sA, A.orgId, "assistant", "staff", "Thank you for your message!", ago, A.userId);
  const mGuest = await msg(sA, A.orgId, "user", null, "Can you send a driver at 9am tomorrow?", ago, null);
  const mAi = await msg(sA, A.orgId, "assistant", "claude", "We will send a driver at 9am.", ago, null); // AI reply, not staff
  // an overdue commitment inserted directly (due 1h ago) so the attention inbox has a deterministic item
  const mB = await msg(sB, B.orgId, "assistant", "staff", "We'll bring extra towels at 5pm.", ago, B.userId);
  // staff message claiming a user of ANOTHER org as owner must not be linked
  const mForeign = await msg(sA, A.orgId, "assistant", "staff", "Late checkout 2pm confirmed.", ago, B.userId);
  return { sA, sB, bookingId: booking.id as string, bookingB: bookingB.id as string, m1, mNone, mGuest, mAi, mB, mForeign };
});

const svc = await import("../../src/features/concierge/commitments-service");
const actions = await import("../../src/features/concierge/commitments-actions");
const { collectAttentionItems } = await import("../../src/features/attention/attention-signals");
const ok = (r: { result?: unknown; error?: string; redirect?: string }) => !r.error && (r.result as { ok?: boolean } | undefined)?.ok === true;

// ── Extraction (no AI key in this env) ──
const r1 = await svc.scanOrgCommitments(A.orgId);
check("scan ran without AI (heuristic path)", r1.aiConfigured === false && r1.aiMessages === 0 && r1.heuristicMessages === r1.scanned);
check("only staff outbound messages scanned (3 staff msgs)", r1.scanned === 3, `scanned=${r1.scanned}`);
const rowsA = await sql`select * from concierge_commitments where organization_id = ${A.orgId} order by text`;
check("3 commitments created (2 from m1, 1 late-checkout)", rowsA.length === 3, `n=${rowsA.length}`);
check("inbound guest + AI reply + thanks create nothing", !rowsA.some((r) => [seeded.mGuest, seeded.mAi, seeded.mNone].includes(r.source_message_id)));
check("all heuristic, booking + villa linked, owner = org A staff",
  rowsA.every((r) => r.extracted_by === "heuristic" && r.booking_id === seeded.bookingId && r.villa_id !== null && r.session_id === seeded.sA));
const driver = rowsA.find((r) => /driver/i.test(r.text))!;
check("owner set to the staff user who wrote it", driver.owner_user_id === A.userId);
const foreign = rowsA.find((r) => /checkout/i.test(r.text))!;
check("foreign-org staff user is NOT linked as owner", foreign.owner_user_id === null);
check("driver due = 9am WITA on the right day", driver.due_at !== null &&
  new Date(driver.due_at).toLocaleString("en-GB", { timeZone: "Asia/Makassar", hour: "2-digit", minute: "2-digit", hour12: false }) === "09:00");

// idempotent
const r2 = await svc.scanOrgCommitments(A.orgId);
const countA = Number((await sql`select count(*)::int n from concierge_commitments where organization_id = ${A.orgId}`)[0].n);
check("re-run scans nothing and creates no duplicates", r2.scanned === 0 && r2.created === 0 && countA === 3);
// even force-reinsert the same source is blocked by the unique index
const dup = await sql`insert into concierge_commitments (organization_id, source_kind, source_message_id, seq, text)
  values (${A.orgId}, 'concierge', ${seeded.m1}, 0, 'dup') on conflict do nothing returning id`;
check("unique (org, kind, message, seq) blocks duplicates", dup.length === 0);

// ── Surface + actions ──
loginAs(A);
const byBooking = await act(() => actions.listCommitmentsAction({ bookingId: seeded.bookingId }));
check("list by booking returns the 3", ok(byBooking) && ((byBooking.result as { items: unknown[] }).items.length === 3));
const bySession = await act(() => actions.listCommitmentsAction({ sessionId: seeded.sA }));
check("list by session returns the 3", ok(bySession) && ((bySession.result as { items: unknown[] }).items.length === 3));
check("both/neither target rejected", !ok(await act(() => actions.listCommitmentsAction({}))) &&
  !ok(await act(() => actions.listCommitmentsAction({ bookingId: seeded.bookingId, sessionId: seeded.sA }))));
const scanNow = await act(() => actions.scanCommitmentsNowAction({ bookingId: seeded.bookingId }));
check("scan-now works with no AI configured and reports it", ok(scanNow) && (scanNow.result as { aiConfigured?: boolean }).aiConfigured === false);

const ac = rowsA.find((r) => /AC/.test(r.text))!;
check("mark done", ok(await act(() => actions.setCommitmentStatusAction({ id: ac.id, status: "done" }))));
let after = (await sql`select status, resolved_by, resolved_at from concierge_commitments where id = ${ac.id}`)[0];
check("done stored with resolver + timestamp", after.status === "done" && after.resolved_by === A.userId && after.resolved_at !== null);
check("dismiss", ok(await act(() => actions.setCommitmentStatusAction({ id: foreign.id, status: "dismissed" }))));
check("reopen clears resolution", ok(await act(() => actions.setCommitmentStatusAction({ id: ac.id, status: "open" }))) &&
  (await sql`select resolved_at from concierge_commitments where id = ${ac.id}`)[0].resolved_at === null);
check("invalid status / id rejected", !ok(await act(() => actions.setCommitmentStatusAction({ id: ac.id, status: "bogus" as never }))) &&
  !ok(await act(() => actions.setCommitmentStatusAction({ id: "not-a-uuid", status: "done" }))));
check("audit rows written", Number((await sql`select count(*)::int n from audit_events where organization_id = ${A.orgId} and action like 'concierge_commitment.%'`)[0].n) >= 3);

// ── Attention inbox: open + overdue shows, due-later and done do not ──
await sql`update concierge_commitments set due_at = now() - interval '2 days', status = 'open' where id = ${driver.id}`;
await sql`update concierge_commitments set due_at = now() + interval '30 hours', status = 'open' where id = ${ac.id}`;
await sql`update concierge_commitments set due_at = now() - interval '1 hour', status = 'done' where id = ${foreign.id}`;
const inbox = await collectAttentionItems(A.orgId);
const cItems = inbox.items.filter((i) => i.kind === "commitment_due");
check("attention: overdue open commitment listed, link to booking", cItems.some((i) => i.entityId === driver.id && i.href === `/dashboard/bookings/${seeded.bookingId}`));
check("attention: not-yet-due and done commitments absent", !cItems.some((i) => i.entityId === ac.id || i.entityId === foreign.id));
check("attention: overdue 2 days = high severity", cItems.find((i) => i.entityId === driver.id)?.severity === "high");
check("attention: no source failed", !inbox.failedSources.includes("commitment_due"));
await sql`update concierge_commitments set due_at = now() + interval '1 hour' where id = ${ac.id}`;
check("attention: due within 2h appears (low)", (await collectAttentionItems(A.orgId)).items.some((i) => i.kind === "commitment_due" && i.entityId === ac.id && i.severity === "low"));

// ── Org B attacks org A ──
const rB = await svc.scanOrgCommitments(B.orgId);
const rowsB = await sql`select * from concierge_commitments where organization_id = ${B.orgId}`;
check("org B scan only touched B's message", rB.scanned === 1 && rowsB.length === 1 && rowsB[0].session_id === seeded.sB && rowsB[0].booking_id === null);
check("B's commitments don't leak into A's attention", !(await collectAttentionItems(B.orgId)).items.some((i) => i.entityId === driver.id));
loginAs(B);
check("B can't list A's booking / session", !ok(await act(() => actions.listCommitmentsAction({ bookingId: seeded.bookingId }))) &&
  !ok(await act(() => actions.listCommitmentsAction({ sessionId: seeded.sA }))));
check("B can't scan-now against A's booking", !ok(await act(() => actions.scanCommitmentsNowAction({ bookingId: seeded.bookingId }))));
check("B can't mark A's commitment", !ok(await act(() => actions.setCommitmentStatusAction({ id: driver.id, status: "done" }))) &&
  !ok(await act(() => actions.setCommitmentStatusAction({ id: driver.id, status: "dismissed" }))));
check("A's commitment untouched by B", (await sql`select status from concierge_commitments where id = ${driver.id}`)[0].status === "open");
check("B's own items still manageable", ok(await act(() => actions.setCommitmentStatusAction({ id: rowsB[0].id, status: "done" }))));
// a message that points at a foreign booking must never link it (service-level re-verification)
const fm = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const id = (await tx`insert into guest_ai_concierge_sessions (guest_stay_token_id, booking_id, organization_id) values (${randomUUID()}, ${seeded.bookingB}, ${A.orgId}) returning id`)[0].id as string;
  await tx`insert into guest_ai_concierge_messages (session_id, organization_id, role, content, model) values (${id}, ${A.orgId}, 'assistant', 'We will send the invoice tomorrow.', 'staff')`;
  return id;
});
await svc.scanOrgCommitments(A.orgId);
const leak = await sql`select booking_id from concierge_commitments where session_id = ${fm}`;
check("foreign booking id on a session is not linked", leak.length === 1 && leak[0].booking_id === null);

done();
