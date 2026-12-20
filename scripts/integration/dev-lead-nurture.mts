// Dev OS lead nurture + speed-to-lead on a THROWAWAY local Postgres (after
// drizzle/0209_lead_nurture.sql is applied): lead org backfill + stamping,
// sequences / steps, enrollment, the engine (send window, idempotency,
// WhatsApp test mode, real email path with unsubscribe header via a captured
// provider), stop on reply / STOP / lead closed, unsubscribe link,
// re-subscribe, SLA alerts, and org B attacking org A.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test NODE_OPTIONS="--require <bigint-json.cjs>" \
//     WHATSAPP_PROVIDER=dry_run EMAIL_DRY_RUN=0 RESEND_API_KEY=re_test_key_local RESEND_FROM_EMAIL=test@example.com \
//     DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/dev-lead-nurture.mts
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { sql, check, done, makeOrg, loginAs, act, fd, tag } from "./_harness/world.mts";

const A = await makeOrg("NurtureA", "developer");
const B = await makeOrg("NurtureB", "developer");

const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"nu" + tag}, 'Ridge Villas', 'Uluwatu') returning id`;
  const mkLead = async (name: string, phone: string | null, email: string | null, opts: { org?: string | null; started?: string } = {}) => {
    const org = opts.org === undefined ? A.orgId : opts.org;
    const [c] = await tx`insert into contacts (full_name, organization_id, phone, whatsapp_phone, email) values (${name}, ${org}, ${phone}, ${phone}, ${email}) returning id`;
    const [r] = await tx`insert into contact_roles (contact_id, role, scope, scope_project_id, status, organization_id, started_at)
                         values (${c.id}, 'lead', 'project', ${p.id}, 'new', ${org}, ${opts.started ?? new Date().toISOString()}) returning id`;
    return { contactId: c.id as string, roleId: r.id as string };
  };
  const l1 = await mkLead(`Anna ${tag}`, `+62 811 ${tag.length}000 ${Math.floor(Math.random() * 9000 + 1000)}`, `anna-${tag}@example.com`);
  const l2 = await mkLead(`Boris ${tag}`, `+62 812 ${Math.floor(Math.random() * 900000 + 100000)}`, null);
  const l3 = await mkLead(`Chen ${tag}`, null, `chen-${tag}@example.com`);
  // Legacy bug: a lead role created without an org (contact too).
  const legacy = await mkLead(`Legacy ${tag}`, null, null, { org: null });
  // SLA: one fresh lead waiting 2h, one answered.
  const waiting = await mkLead(`Wait ${tag}`, null, null, { started: new Date(Date.now() - 2 * 3_600_000).toISOString() });
  const answered = await mkLead(`Answered ${tag}`, null, null, { started: new Date(Date.now() - 2 * 3_600_000).toISOString() });
  await tx`insert into contact_interactions (contact_id, interaction_type, direction, occurred_at, subject, related_role_id, review_status)
           values (${answered.contactId}, 'call', 'outbound', now() - interval '100 minutes', 'Called', ${answered.roleId}, 'not_required')`;
  const [pb] = await tx`insert into projects (organization_id, slug, name, location) values (${B.orgId}, ${"nub" + tag}, 'B Project', 'Canggu') returning id`;
  const [cb] = await tx`insert into contacts (full_name, organization_id, email) values ('B lead', ${B.orgId}, ${`b-${tag}@example.com`}) returning id`;
  const [rb] = await tx`insert into contact_roles (contact_id, role, scope, scope_project_id, status, organization_id) values (${cb.id}, 'lead', 'project', ${pb.id}, 'new', ${B.orgId}) returning id`;
  return { projectId: p.id as string, l1, l2, l3, legacy, waiting, answered, bRole: rb.id as string };
});

// ---- migration backfill (re-run the idempotent migration) ----
await sql.unsafe(readFileSync("drizzle/0209_lead_nurture.sql", "utf8"));
const [lg] = await sql`select r.organization_id ro, c.organization_id co from contact_roles r join contacts c on c.id = r.contact_id where r.id = ${seeded.legacy.roleId}`;
check("backfill: org-less lead gets its project's org (role + contact)", lg.ro === A.orgId && lg.co === A.orgId);

const actions = await import("../../src/lib/development/server/sales/nurture-actions");
const reads = await import("../../src/lib/development/server/sales/nurture");
const engine = await import("../../src/lib/development/server/sales/nurture-engine");
const unsub = await import("../../src/lib/development/server/sales/nurture-unsubscribe");
const leadActions = await import("../../src/lib/development/server/lead-actions");
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;

const captured: Array<{ to: string; subject: string; bodyText: string; headers?: Record<string, string> }> = [];
// Safety: never let this test reach the network. Requests to Resend are
// captured (the exact JSON payload the app would send) and answered 200.
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  if (String(url) === "https://api.resend.com/emails") {
    const b = JSON.parse(String(init?.body ?? "{}"));
    captured.push({ to: b.to?.[0], subject: b.subject, bodyText: b.text, headers: b.headers });
    return new Response(JSON.stringify({ id: `re_${captured.length}` }), { status: 200, headers: { "content-type": "application/json" } });
  }
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

// ---- sequences ----
loginAs(A);
const created = await act(() => actions.createSequenceAction({ name: `New enquiry ${tag}`, projectId: seeded.projectId }));
const seqId = (created.result as { sequenceId?: string })?.sequenceId!;
const detail0 = await reads.getSequenceDetail(A.orgId, seqId);
check("sequence created OFF with 3 starter steps", ok(created) && detail0?.sequence.isActive === false && detail0.steps.length === 3, JSON.stringify(created).slice(0, 600));
check("unknown placeholder refused", !ok(await act(() => actions.saveStepAction({ sequenceId: seqId, channel: "whatsapp", delayHours: 1, body: "Hi {{frist_name}}" }))));
check("email step without subject refused", !ok(await act(() => actions.saveStepAction({ sequenceId: seqId, channel: "email", delayHours: 1, body: "Hello there" }))));
check("bad template SID refused", !ok(await act(() => actions.saveStepAction({ sequenceId: seqId, channel: "whatsapp", delayHours: 1, body: "Hello", whatsappContentSid: "nope" }))));
check("org B can't see or edit A's sequence", (await reads.getSequenceDetail(B.orgId, seqId)) === null);

const enr = await act(() => actions.enrollLeadsAction({ sequenceId: seqId, contactRoleIds: [seeded.l1.roleId, seeded.l2.roleId, seeded.l3.roleId, seeded.bRole] }));
check("enroll 3 own leads; B's lead silently not enrolled", ok(enr) && (enr.result as { enrolled: number }).enrolled === 3, JSON.stringify(enr.result));
const again = await act(() => actions.enrollLeadsAction({ sequenceId: seqId, contactRoleIds: [seeded.l1.roleId] }));
check("same lead can't be enrolled twice while running", !ok(again));

// Engine does nothing while the sequence is OFF.
const T0 = new Date("2030-01-07T02:00:00Z"); // Monday 10:00 WITA
let m = await engine.runLeadNurtureForOrg(A.orgId, T0);
check("sequence off → nothing sent", m.sent + m.dryRun + m.skipped + m.failed === 0, JSON.stringify(m));

check("activate", ok(await act(() => actions.setSequenceActiveAction({ sequenceId: seqId, active: true }))));

// ---- step 1 (WhatsApp, test mode) ----
m = await engine.runLeadNurtureForOrg(A.orgId, T0);
check("step 1 WhatsApp: test-mode for leads with a phone, skipped without one", m.dryRun === 2 && m.skipped === 1, JSON.stringify(m));
const [noPhone] = await sql`select ns.status, ns.reason from nurture_sends ns join nurture_enrollments e on e.id = ns.enrollment_id where e.contact_role_id = ${seeded.l3.roleId}`;
check("…reason recorded: no WhatsApp number", noPhone?.reason === "no_whatsapp_number");
m = await engine.runLeadNurtureForOrg(A.orgId, T0);
check("re-run at the same time sends nothing twice", m.sent + m.dryRun + m.skipped === 0, JSON.stringify(m));
const [nx] = await sql`select next_step_order, next_run_at from nurture_enrollments where contact_role_id = ${seeded.l1.roleId} and sequence_id = ${seqId}`;
check("advanced to step 2 in 48h", nx.next_step_order === 2 && new Date(nx.next_run_at).toISOString() === "2030-01-09T02:00:00.000Z", JSON.stringify(nx));

// ---- night: deferred to 09:00 ----
const NIGHT = new Date("2030-01-09T14:00:00Z"); // 22:00 WITA
m = await engine.runLeadNurtureForOrg(A.orgId, NIGHT);
check("at 22:00 Bali nothing is sent, steps deferred to 09:00", m.sent + m.dryRun === 0 && m.deferred >= 1, JSON.stringify(m));
const [deferred] = await sql`select next_run_at from nurture_enrollments where contact_role_id = ${seeded.l1.roleId} and sequence_id = ${seqId}`;
check("…next run at 09:00 WITA next day", new Date(deferred.next_run_at).toISOString() === "2030-01-10T01:00:00.000Z");

// ---- step 2 (email, real path via captured provider) ----
const T2 = new Date("2030-01-10T03:00:00Z");
m = await engine.runLeadNurtureForOrg(A.orgId, T2);
const annaMail = captured.find((c) => c.to.startsWith("anna-"));
check("step 2 email sent to leads with email", m.sent >= 1 && !!annaMail, JSON.stringify(m));
check("…subject + first name rendered", !!annaMail && annaMail.subject.includes("Ridge Villas") && /Hi Anna/.test(annaMail.bodyText));
check("…List-Unsubscribe headers + link in body", !!annaMail?.headers?.["List-Unsubscribe"] && annaMail.headers["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click" && /\/unsubscribe\//.test(annaMail.bodyText));
const [act1] = await sql`select count(*)::int n from crm_activities where subject_id = ${seeded.l1.roleId} and metadata->>'automated' = 'true'`;
check("sent message logged on the lead timeline as automated", act1.n === 1);
const stl0 = await reads.getSpeedToLead(A.orgId);
check("automated follow-ups don't count as a human reply", stl0.waiting.some((w) => w.roleId === seeded.l1.roleId));

// ---- stops ----
const [l1c] = await sql`select phone from contacts where id = ${seeded.l1.contactId}`;
const [l2c] = await sql`select phone from contacts where id = ${seeded.l2.contactId}`;
await sql`insert into whatsapp_messages (provider, external_message_sid, organization_id, direction, from_phone, to_phone, body, status, occurred_at, message_type)
          values ('twilio', ${"SM" + randomUUID()}, ${A.orgId}, 'inbound', ${String(l1c.phone).replace(/\s/g, "")}, '+6200000', 'Yes please send the price list', 'received', now(), 'text')`;
await sql`insert into whatsapp_messages (provider, external_message_sid, organization_id, direction, from_phone, to_phone, body, status, occurred_at, message_type)
          values ('twilio', ${"SM" + randomUUID()}, ${A.orgId}, 'inbound', ${String(l2c.phone).replace(/\s/g, "")}, '+6200000', 'STOP', 'received', now(), 'text')`;
await sql`update contact_roles set status = 'reservation' where id = ${seeded.l3.roleId}`;
m = await engine.runLeadNurtureForOrg(A.orgId, T2);
const st = Object.fromEntries(
  (await sql`select contact_role_id, status, stop_reason from nurture_enrollments where sequence_id = ${seqId}`).map((r) => [r.contact_role_id, r]),
);
check("reply on WhatsApp stops the sequence (replied)", st[seeded.l1.roleId].stop_reason === "replied");
check("STOP opts the buyer out and stops the sequence", st[seeded.l2.roleId].stop_reason === "opted_out" && m.optOuts === 1, JSON.stringify(m));
check("reservation stops the sequence (lead closed)", st[seeded.l3.roleId].stop_reason === "lead_closed");
const [b2] = await sql`select marketing_opt_out_source s from contacts where id = ${seeded.l2.contactId}`;
check("…opt-out source = whatsapp_stop", b2.s === "whatsapp_stop");

// Re-subscribe: old STOP is not re-applied.
check("re-subscribe (buyer asked)", ok(await act(() => actions.setLeadOptOutAction({ contactRoleId: seeded.l2.roleId, optedOut: false }))));
await engine.runLeadNurtureForOrg(A.orgId, T2);
const [b3] = await sql`select marketing_opt_out_at from contacts where id = ${seeded.l2.contactId}`;
check("…the old STOP message doesn't opt them out again", b3.marketing_opt_out_at === null);

// ---- unsubscribe link ----
const [tok] = await sql`select unsubscribe_token t from nurture_enrollments where contact_role_id = ${seeded.l2.roleId}`;
const info = await unsub.getUnsubscribeInfo(tok.t);
check("unsubscribe page shows the company", !!info && info.optedOut === false);
check("unsubscribe by token", (await unsub.unsubscribeByToken(tok.t)) === true && (await unsub.getUnsubscribeInfo(tok.t))?.optedOut === true);
check("bad token rejected", (await unsub.unsubscribeByToken("short")) === false && (await unsub.getUnsubscribeInfo("x".repeat(30))) === null);
const reEnroll = await act(() => actions.enrollLeadsAction({ sequenceId: seqId, contactRoleIds: [seeded.l2.roleId] }));
check("unsubscribed lead can't be enrolled", !ok(reEnroll));

// ---- createLead: org stamped + auto-enroll ----
check("auto-enroll on", ok(await act(() => actions.updateSequenceAction({ sequenceId: seqId, name: `New enquiry ${tag}`, projectId: seeded.projectId, autoEnrollNewLeads: true }))));
const cl = await act(() => leadActions.createLead(fd({ fullName: `Fresh ${tag}`, email: `fresh-${tag}@example.com`, projectId: seeded.projectId, preferredLanguage: "en" })));
const [fresh] = await sql`select r.id, r.organization_id from contact_roles r join contacts c on c.id = r.contact_id where c.full_name = ${`Fresh ${tag}`}`;
check("createLead stamps the org on the lead role", (cl.result as { ok?: boolean })?.ok === true && fresh?.organization_id === A.orgId, JSON.stringify(cl.result ?? cl.error));
const [fe] = await sql`select count(*)::int n from nurture_enrollments where contact_role_id = ${fresh?.id} and status = 'active'`;
check("…and auto-enrolls it into the active sequence", fe.n === 1);

// ---- speed to lead ----
check("SLA settings: 30 min, wall clock", ok(await act(() => actions.saveSlaSettingsAction({ targetMinutes: 30, workingHoursOnly: false, workStartMinute: 540, workEndMinute: 1080, alertsEnabled: true }))));
check("invalid working hours refused", !ok(await act(() => actions.saveSlaSettingsAction({ targetMinutes: 30, workingHoursOnly: true, workStartMinute: 1000, workEndMinute: 900, alertsEnabled: true }))));
m = await engine.runLeadNurtureForOrg(A.orgId, new Date());
const alerts = await sql`select contact_role_id from lead_sla_alerts where organization_id = ${A.orgId}`;
const alerted = new Set(alerts.map((a) => a.contact_role_id));
check("waiting lead over 30 min → alert", alerted.has(seeded.waiting.roleId), JSON.stringify(m));
check("answered lead → no alert", !alerted.has(seeded.answered.roleId));
const [q] = await sql`select count(*)::int n from notification_queue where organization_id = ${A.orgId} and template_key = 'dev_lead_sla_breach' and dedupe_key like ${`lead-sla:${seeded.waiting.roleId}%`}`;
check("…queued to sales managers + directors (no owner set)", q.n === 2, String(q.n));
const m2 = await engine.runLeadNurtureForOrg(A.orgId, new Date());
check("no duplicate alert on the next run", m2.slaAlerts === 0);
const stl = await reads.getSpeedToLead(A.orgId);
check("speed-to-lead stats: answered lead measured, waiting lead listed", stl.responded >= 1 && stl.waiting.some((w) => w.roleId === seeded.waiting.roleId && w.breached));

// ---- cross-org ----
loginAs(B);
const enrId = (await sql`select id from nurture_enrollments where contact_role_id = ${fresh.id}`)[0].id;
check("org B can't stop A's enrollment", !ok(await act(() => actions.stopEnrollmentAction({ enrollmentId: enrId }))));
check("org B can't enroll A's lead into A's sequence", !ok(await act(() => actions.enrollLeadsAction({ sequenceId: seqId, contactRoleIds: [seeded.waiting.roleId] }))));
check("org B can't switch A's sequence off", !ok(await act(() => actions.setSequenceActiveAction({ sequenceId: seqId, active: false }))));
check("org B can't unsubscribe A's lead", !ok(await act(() => actions.setLeadOptOutAction({ contactRoleId: seeded.waiting.roleId, optedOut: true }))));
const before = (await sql`select count(*)::int n from nurture_sends where organization_id = ${A.orgId}`)[0].n;
await engine.runLeadNurtureForOrg(B.orgId, T2);
const after = (await sql`select count(*)::int n from nurture_sends where organization_id = ${A.orgId}`)[0].n;
check("org B's engine run doesn't touch A's follow-ups", before === after);
const [aud] = await sql`select count(*)::int n from audit_events where organization_id = ${A.orgId} and action like 'dev.nurture.%'`;
check("writes are audited", aud.n >= 5, String(aud.n));

await done();
