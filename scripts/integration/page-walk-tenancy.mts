// Regressions found by the page walk (scripts/page-walk), on a THROWAWAY local
// Postgres: installments + revenue recognition scoped to the caller's org;
// direct-booking guest threads / status snapshots stamped with the hold's org and
// invisible to other tenants (also rows written before the stamp existed); an
// empty tenant gets no demo projects.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("WalkA", "developer");
const B = await makeOrg("WalkB", "developer");
const EMPTY = await makeOrg("WalkE", "developer");
const token = "pw" + tag + "x".repeat(40);
const { hashHoldToken } = await import("../../src/features/direct-booking/token");

const holdId = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"pw" + tag}, ${"Walk Project " + tag}, 'Uluwatu') returning id`;
  const [v] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${p.id}, ${"pwv" + tag}, ${"PWV-" + tag}, ${randomUUID()}) returning id`;
  const [c] = await tx`insert into contacts (full_name, organization_id) values (${"Walk Buyer " + tag}, ${A.orgId}) returning id`;
  const [cg] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type, total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, status, market_price_at_signing_usd_minor, contract_date)
    values (${A.orgId}, ${c.id}, ${v.id}, ${p.id}, ${randomUUID()}, 'off_plan_three_part', 30000000, 480000000000, 16000, 'in_payment', 30000000, '2026-01-01') returning id`;
  await tx`insert into contract_milestones (organization_id, contract_group_id, sequence, name, trigger_type, collection_percent, expected_amount_usd_minor, expected_amount_idr_minor, fx_rate_expected, paid_amount_usd_minor, status)
    values (${A.orgId}, ${cg.id}, 1, 'Deposit', 'on_signing', 100, 30000000, 480000000000, 16000, 5000000, 'partially_paid')`;
  const [h] = await tx`insert into direct_booking_holds (organization_id, hold_code, hold_token_hash, token_prefix, villa_id, project_id, check_in, check_out, nights, currency, total_minor, average_nightly_minor, quote_snapshot_json, expires_at)
    values (${A.orgId}, ${"H-" + tag}, ${hashHoldToken(token)}, 'pwpwpwpw', ${v.id}, ${p.id}, '2027-01-10', '2027-01-14', 4, 'USD', 40000, 10000, '{}', now() + interval '1 day') returning id`;
  return h.id as string;
});

const { listInstallmentPlans } = await import("../../src/lib/development/server/installments");
const { getRevenueRecognitionView } = await import("../../src/lib/development/server/revenue-streams/revenue-recognition-queries");
const msgs = await import("../../src/features/direct-booking/guest-messages");
const { rebuildGuestStatusSnapshotForHold } = await import("../../src/features/direct-booking/guest-status-services");
const { getDevelopmentProjects } = await import("../../src/lib/development/server/projects");

check("installments: owner sees its plan", (await listInstallmentPlans(A.orgId)).length === 1);
check("installments: other org sees none", (await listInstallmentPlans(B.orgId)).length === 0);

loginAs(A);
check("revenue: owner sees its project", (await getRevenueRecognitionView()).projects.length === 1);
loginAs(B);
const rb = await getRevenueRecognitionView();
check("revenue: other org sees nothing", rb.projects.length === 0 && rb.nextUnlock === null);

const thread = await msgs.getOrCreateGuestMessageThreadForToken(token);
check("thread stamped with the hold's org", thread?.organizationId === A.orgId, String(thread?.organizationId));
await rebuildGuestStatusSnapshotForHold(holdId);
const [snap] = await sql`select id, organization_id from direct_booking_guest_status_snapshots where hold_id = ${holdId}`;
check("snapshot stamped with the hold's org", snap?.organization_id === A.orgId);

for (const legacy of [false, true]) {
  if (legacy) {
    await sql`update direct_booking_guest_message_threads set organization_id = null where id = ${thread!.id}`;
    await sql`update direct_booking_guest_status_snapshots set organization_id = null where id = ${snap.id}`;
  }
  const label = legacy ? "legacy NULL org" : "stamped";
  loginAs(A);
  check(`${label}: owner lists the thread`, (await msgs.listAdminThreads()).some((t) => t.id === thread!.id));
  check(`${label}: owner reads thread + snapshot`, !!(await msgs.getAdminThreadById(thread!.id)) && !!(await msgs.getAdminSnapshotById(snap.id)));
  loginAs(B);
  check(`${label}: other org lists neither`, !(await msgs.listAdminThreads()).some((t) => t.id === thread!.id) && !(await msgs.listAdminSnapshots()).some((s) => s.id === snap.id));
  check(`${label}: other org cannot open either`, !(await msgs.getAdminThreadById(thread!.id)) && !(await msgs.getAdminSnapshotById(snap.id)));
  const reply = await msgs.createStaffMessageInThread(thread!.id, "hello", "guest_visible", null, B.orgId);
  check(`${label}: other org cannot reply`, !reply.ok);
}

// Guest AI concierge sessions: stamped on create, legacy NULL resolved by booking.
const [walkBooking] = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  return tx`insert into bookings (organization_id, booking_code, villa_id, check_in, check_out, nights, gross_amount)
    values (${A.orgId}, ${"BKW-" + tag}, ${randomUUID()}, '2027-01-10', '2027-01-12', 2, 100) returning id`;
});
const [stayToken] = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  return tx`insert into guest_stay_tokens (organization_id, booking_id, token_hash, token_prefix, expires_at)
    values (${A.orgId}, ${walkBooking.id}, ${"pwh" + tag}, 'pwpwpwpw', now() + interval '1 day') returning id`;
});
const concierge = await import("../../src/features/guest-ai-concierge/services");
const sessionId = (await concierge.ensureActiveSession({ guestStayTokenId: stayToken.id, bookingId: walkBooking.id }))!;
await concierge.appendMessage({ sessionId, role: "user", content: "hello" });
const [sess] = await sql`select organization_id from guest_ai_concierge_sessions where id = ${sessionId}`;
const [message] = await sql`select organization_id from guest_ai_concierge_messages where session_id = ${sessionId}`;
check("concierge session + message stamped with the booking's org", sess.organization_id === A.orgId && message.organization_id === A.orgId);
for (const legacy of [false, true]) {
  if (legacy) await sql`update guest_ai_concierge_sessions set organization_id = null where id = ${sessionId}`;
  const label = legacy ? "legacy NULL org" : "stamped";
  loginAs(A);
  check(`${label}: owner sees the session`, (await concierge.listAdminSessions()).some((s) => s.id === sessionId) && !!(await concierge.getAdminSessionDetail(sessionId)).session);
  loginAs(B);
  check(`${label}: other org does not`, !(await concierge.listAdminSessions()).some((s) => s.id === sessionId) && !(await concierge.getAdminSessionDetail(sessionId)).session);
}

// Audit + security logs: platform rows (NULL org, no actor) belong to no tenant;
// an unstamped row about a user belongs to that user's org only.
const mark = "pwaudit." + tag;
const [userA] = await sql`select id from app_users where organization_id = ${A.orgId} limit 1`;
await sql`insert into audit_events (action, entity_type, actor_user_id, organization_id) values
  (${mark + ".system"}, 'job_run', null, null), (${mark + ".legacy"}, 'x', ${userA.id}, null), (${mark + ".own"}, 'x', null, ${A.orgId})`;
await sql`insert into auth_security_events (event_type, app_user_id, organization_id) values
  (${mark + ".system"}, null, null), (${mark + ".legacy"}, ${userA.id}, null), (${mark + ".own"}, null, ${A.orgId})`;
const { listAuditEvents } = await import("../../src/features/audit/services");
const { listSecurityEventsForAdmin } = await import("../../src/features/security-baseline/mfa-services");
for (const [who, org, want] of [["owner", A, [".legacy", ".own"]], ["other org", B, []]] as const) {
  loginAs(org);
  const audit = (await listAuditEvents()).map((e) => e.action).filter((a) => a.startsWith(mark)).map((a) => a.slice(mark.length)).sort();
  const auth = (await listSecurityEventsForAdmin()).map((e) => e.eventType).filter((a) => a.startsWith(mark)).map((a) => a.slice(mark.length)).sort();
  check(`audit log: ${who} sees only its rows`, audit.join() === want.join(), audit.join());
  check(`security log: ${who} sees only its rows`, auth.join() === want.join(), auth.join());
}

loginAs(EMPTY);
check("empty tenant gets no demo projects", (await getDevelopmentProjects()).length === 0);

await done();
