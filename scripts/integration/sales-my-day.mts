// Dev OS sales "My day" + post-call debrief on a THROWAWAY local Postgres (no migration needed).
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w5c \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/sales-my-day.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("DayA", "developer");
const B = await makeOrg("DayB", "developer");
// A second salesperson in org A.
const authC = randomUUID();
await sql`insert into auth.users (id) values (${authC})`;
const [uC] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${authC}, ${"dayc-" + tag + "@example.test"}, 'Sales C', ${A.orgId}) returning id`;
await sql`insert into user_roles (user_id, role_id) select ${uC.id}, id from roles where key = 'super_admin'`;
const C = { orgId: A.orgId, userId: uC.id as string, authId: authC, email: "dayc-" + tag + "@example.test" };

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const hoursAhead = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const dayStr = (d: number) => new Date(Date.now() + 8 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10);

const S = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const proj = async (org: string, n: string) =>
    (await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"md" + n + tag + Math.floor(Math.random() * 1e6)}, ${"Proj " + n}, 'Uluwatu') returning id`)[0].id as string;
  const pA = await proj(A.orgId, "A");
  const pB = await proj(B.orgId, "B");
  const contact = async (org: string, name: string) =>
    (await tx`insert into contacts (organization_id, full_name) values (${org}, ${name}) returning id`)[0].id as string;
  const lead = async (org: string, project: string, name: string, assigned: string | null, startedH: number, status = "new") => {
    const c = await contact(org, name);
    const [r] = await tx`insert into contact_roles (contact_id, organization_id, role, scope, scope_project_id, status, started_at, assigned_to)
      values (${c}, ${org}, 'lead', 'project', ${project}, ${status}, ${hoursAgo(startedH)}, ${assigned}) returning id`;
    return { contactId: c, roleId: r.id as string };
  };
  // Leads (org A)
  const waitMine = await lead(A.orgId, pA, "Waiting Mine", A.userId, 0.1);       // just arrived, not breached (working hours may zero it)
  const waitOld = await lead(A.orgId, pA, "Waiting Old", A.userId, 24 * 5);       // 5 days, certainly breached
  const waitOther = await lead(A.orgId, pA, "Waiting Other", C.userId, 24 * 3);
  const waitFree = await lead(A.orgId, pA, "Waiting Unassigned", null, 24 * 2);
  const answered = await lead(A.orgId, pA, "Already Called", A.userId, 24 * 2);
  await tx`insert into crm_activities (organization_id, subject_type, subject_id, kind, title, occurred_at, metadata)
    values (${A.orgId}, 'lead', ${answered.roleId}, 'call', 'Call: reached', ${hoursAgo(24)}, '{"automated": false}'::jsonb)`;
  // org B lead that must never show up for A
  const bLead = await lead(B.orgId, pB, "B Waiting", B.userId, 24 * 5);
  // Replied: sequence stopped 'replied', nobody answered since
  const repl = await lead(A.orgId, pA, "Replied Lead", A.userId, 24 * 4);
  await tx`update contact_roles set status = 'contacted' where id = ${repl.roleId}`;
  await tx`insert into crm_activities (organization_id, subject_type, subject_id, kind, title, occurred_at) values (${A.orgId}, 'lead', ${repl.roleId}, 'call', 'earlier call', ${hoursAgo(80)})`;
  const [seq] = await tx`insert into nurture_sequences (organization_id, name) values (${A.orgId}, 'Welcome') returning id`;
  await tx`insert into nurture_enrollments (organization_id, sequence_id, contact_role_id, contact_id, status, stop_reason, unsubscribe_token, stopped_at)
    values (${A.orgId}, ${seq.id}, ${repl.roleId}, ${repl.contactId}, 'stopped', 'replied', ${"tok" + tag}, ${hoursAgo(3)})`;
  // Replied but already answered afterwards -> must not show
  const repl2 = await lead(A.orgId, pA, "Replied Answered", A.userId, 24 * 4);
  await tx`update contact_roles set status = 'contacted' where id = ${repl2.roleId}`;
  await tx`insert into nurture_enrollments (organization_id, sequence_id, contact_role_id, contact_id, status, stop_reason, unsubscribe_token, stopped_at)
    values (${A.orgId}, ${seq.id}, ${repl2.roleId}, ${repl2.contactId}, 'stopped', 'replied', ${"tok2" + tag}, ${hoursAgo(10)})`;
  await tx`insert into crm_activities (organization_id, subject_type, subject_id, kind, title, occurred_at) values (${A.orgId}, 'lead', ${repl2.roleId}, 'call', 'call back', ${hoursAgo(2)})`;
  // Tasks
  const task = async (org: string, subj: string, title: string, dueH: number, assignee: string | null, status = "open") =>
    (await tx`insert into crm_tasks (organization_id, subject_type, subject_id, title, due_at, assignee_user_id, status)
      values (${org}, 'lead', ${subj}, ${title}, ${hoursAhead(dueH)}, ${assignee}, ${status}) returning id`)[0].id as string;
  const tOver = await task(A.orgId, waitOther.roleId, "Overdue callback", -50, A.userId);
  const tFuture = await task(A.orgId, answered.roleId, "Next week", 24 * 7, A.userId);
  const tDone = await task(A.orgId, answered.roleId, "Already done", -5, A.userId, "done");
  const tOther = await task(A.orgId, answered.roleId, "Colleague task", -5, C.userId);
  const tB = await task(B.orgId, bLead.roleId, "B task", -5, B.userId);
  // Villas / offers / holds
  const villa = async (project: string, code: string) =>
    (await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${project}, ${"mdv" + code + tag}, ${code}, ${"Villa " + code}, ${randomUUID()}, 'ready') returning id`)[0].id as string;
  const vA1 = await villa(pA, "A1"); const vA2 = await villa(pA, "A2"); const vA3 = await villa(pA, "A3"); const vB1 = await villa(pB, "B1");
  const offer = async (org: string, v: string, tok: string, by: string, viewedH: number | null, validH = 100, revoked = false) =>
    tx`insert into sales_offers (organization_id, villa_id, token, price_usd_minor, buyer_name, valid_until, created_by, view_count, last_viewed_at, revoked_at)
       values (${org}, ${v}, ${tok + tag}, 50000000, ${"Buyer " + tok}, ${hoursAhead(validH)}, ${by}, ${viewedH === null ? 0 : 2}, ${viewedH === null ? null : hoursAgo(viewedH)}, ${revoked ? hoursAgo(1) : null})`;
  await offer(A.orgId, vA1, "hot", A.userId, 2);
  await offer(A.orgId, vA2, "cold", A.userId, 200);       // viewed long ago
  await offer(A.orgId, vA3, "unseen", A.userId, null);    // never opened
  await offer(A.orgId, vA1, "other", C.userId, 1);        // someone else's
  await offer(A.orgId, vA2, "revoked", A.userId, 1, 100, true);
  await offer(B.orgId, vB1, "bhot", B.userId, 1);
  const hold = async (org: string, v: string, by: string, h: number) =>
    tx`insert into unit_sales_controls (villa_id, organization_id, hold_until, hold_note, held_by) values (${v}, ${org}, ${hoursAhead(h)}, 'VIP', ${by})`;
  await hold(A.orgId, vA1, A.userId, 10);                 // expiring
  await hold(A.orgId, vA2, C.userId, 5);                  // someone else's
  await hold(A.orgId, vA3, A.userId, 24 * 20);            // far away
  await hold(B.orgId, vB1, B.userId, 3);
  // Deal with an overdue manual item; buyer has a role assigned to A
  const dealBuyer = await lead(A.orgId, pA, "Deal Buyer", A.userId, 24 * 30, "contract_signed");
  const [tplId] = [randomUUID()];
  const [cg] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type, status,
      total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date)
    values (${A.orgId}, ${dealBuyer.contactId}, ${vA1}, ${pA}, ${tplId}, 'completed_leasehold', 'in_payment', 50000000, 800000000000, 16000, 50000000, ${dayStr(-20)}) returning id`;
  await tx`insert into deal_checklist_items (organization_id, contract_group_id, item_key, stage, label, due_date)
    values (${A.orgId}, ${cg.id}, ${"custom:" + tag}, 'payments', 'Collect transfer proof', ${dayStr(-3)})`;
  return { pA, pB, waitMine, waitOld, waitOther, waitFree, answered, bLead, repl, repl2, tOver, tFuture, tDone, tOther, tB, vA1, vA2, vA3, cg: cg.id as string, dealBuyer };
});

const reads = await import("../../src/lib/development/server/sales/my-day");
const actions = await import("../../src/lib/development/server/sales/my-day-actions");
const keys = (d: { items: { key: string }[] }) => new Set(d.items.map((i) => i.key));

// ---------- reads: mine ----------
const mine = await reads.getMyDay(A.orgId, A.userId);
const km = keys(mine);
check("no read failed", mine.failed.length === 0, JSON.stringify(mine.failed));
check("old unanswered lead (mine) listed + late", mine.items.some((i) => i.key === `lead:${S.waitOld.roleId}` && i.late));
check("unassigned unanswered lead included in mine, flagged", mine.items.some((i) => i.key === `lead:${S.waitFree.roleId}` && i.unassigned));
check("colleague's lead NOT in mine", !km.has(`lead:${S.waitOther.roleId}`));
check("lead that already got a human call not waiting", !km.has(`lead:${S.answered.roleId}`));
check("org B lead never shows", !km.has(`lead:${S.bLead.roleId}`));
check("replied lead shows (nobody answered)", km.has(`replied:${S.repl.roleId}`));
check("replied lead already answered hidden", !km.has(`replied:${S.repl2.roleId}`));
check("overdue task shows with a lead link", mine.items.some((i) => i.key === `task:${S.tOver}` && i.late && i.leadRoleId === S.waitOther.roleId && i.taskId === S.tOver));
check("future / done / colleague / org-B tasks hidden", ![S.tFuture, S.tDone, S.tOther, S.tB].some((t) => km.has(`task:${t}`)));
check("recently opened offer shows", [...km].some((k) => k.startsWith("offer:")) && mine.counts.offer_viewed === 1, String(mine.counts.offer_viewed));
check("expiring hold shows, far / colleague / org B hold hidden", mine.counts.hold_expiring === 1 && km.has(`hold:${S.vA1}`), JSON.stringify(mine.counts));
check("overdue deal item shows (buyer assigned to me)", km.has(`deal:${S.cg}`) && mine.items.find((i) => i.key === `deal:${S.cg}`)!.late, JSON.stringify(mine.items.filter((i) => i.kind === "deal_deadline")));
const idx = (k: string) => mine.items.findIndex((i) => i.key === k);
check("ranking: breached lead before overdue task", idx(`lead:${S.waitOld.roleId}`) < idx(`task:${S.tOver}`));
check("ranking is non-increasing", mine.items.every((it, n) => n === 0 || mine.items[n - 1].urgency >= it.urgency));
check("counts match items", Object.values(mine.counts).reduce((a, b) => a + b, 0) === mine.items.length);

// ---------- reads: colleague + team + org B ----------
const mineC = await reads.getMyDay(A.orgId, C.userId);
const kc = keys(mineC);
check("colleague sees own lead + task + hold + offer, not mine", kc.has(`lead:${S.waitOther.roleId}`) && kc.has(`task:${S.tOther}`) && kc.has(`hold:${S.vA2}`) && !kc.has(`lead:${S.waitOld.roleId}`) && !kc.has(`task:${S.tOver}`));
const team = await reads.getMyDay(A.orgId, null);
const kt = keys(team);
check("team view has everyone's items", kt.has(`lead:${S.waitOld.roleId}`) && kt.has(`lead:${S.waitOther.roleId}`) && kt.has(`task:${S.tOther}`) && team.counts.hold_expiring === 2 && team.counts.offer_viewed === 2);
check("team view has no org B data", ![S.bLead.roleId].some((r) => kt.has(`lead:${r}`)) && !kt.has(`task:${S.tB}`));
const teamB = await reads.getMyDay(B.orgId, null);
check("org B sees only its own", teamB.items.length > 0 && [...keys(teamB)].every((k) => !k.includes(S.waitOld.roleId) && !k.includes(S.tOver)) && keys(teamB).has(`lead:${S.bLead.roleId}`));
check("getDebriefLead refuses other org", (await reads.getDebriefLead(B.orgId, S.waitOld.roleId)) === null && (await reads.getDebriefLead(A.orgId, S.waitOld.roleId)) !== null);

// ---------- debrief ----------
loginAs(A);
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const res = (r: { result?: unknown }) => r.result as { ok: boolean; error?: string; taskCreated?: boolean; statusChanged?: boolean; warning?: string };
const day = dayStr(2);
const d1 = await act(() => actions.submitCallDebrief({ contactRoleId: S.waitOld.roleId, outcome: "reached", notes: "Wants a 2BR", nextStep: "Send floor plans", nextTaskDate: day, newStatus: "contacted" }));
check("debrief ok with task + status", ok(d1) && res(d1).taskCreated === true && res(d1).statusChanged === true && !res(d1).warning, JSON.stringify(d1));
const [act1] = await sql`select kind, title, body, actor_app_user_id, metadata from crm_activities where subject_id = ${S.waitOld.roleId} and metadata->>'source' = 'my_day_debrief'`;
check("call activity recorded, not automated, by me", act1?.kind === "call" && act1.actor_app_user_id === A.userId && act1.metadata.automated === false && act1.body.includes("Next step: Send floor plans"), JSON.stringify(act1));
const [tk] = await sql`select title, assignee_user_id, due_at, status, subject_type, organization_id from crm_tasks where subject_id = ${S.waitOld.roleId}`;
check("follow-up task created for me, due 09:00 Bali on chosen day", tk?.title === "Send floor plans" && tk.assignee_user_id === A.userId && tk.status === "open" && tk.organization_id === A.orgId && new Date(tk.due_at).toISOString() === `${day}T01:00:00.000Z`, JSON.stringify(tk));
const [role1] = await sql`select status from contact_roles where id = ${S.waitOld.roleId}`;
check("status moved via the existing guarded rules", role1.status === "contacted");
const after = await reads.getMyDay(A.orgId, A.userId);
check("lead no longer waiting after the call (counts as first reply)", !keys(after).has(`lead:${S.waitOld.roleId}`));
const [aud] = await sql`select count(*)::int n from audit_events where action = 'lead.call_debrief' and entity_id = ${S.waitOld.roleId}`;
check("audit event written", aud.n === 1);

const d2 = await act(() => actions.submitCallDebrief({ contactRoleId: S.waitFree.roleId, outcome: "no_answer", notes: "", nextStep: "", nextTaskDate: "", newStatus: "" }));
check("no-answer debrief with no notes/task/status is fine", ok(d2) && res(d2).taskCreated === false && res(d2).statusChanged === false);
const [t2] = await sql`select count(*)::int n from crm_tasks where subject_id = ${S.waitFree.roleId}`;
check("no task created without a date", t2.n === 0);

const dBadStatus = await act(() => actions.submitCallDebrief({ contactRoleId: S.waitOther.roleId, outcome: "reached", notes: "x", nextStep: "", nextTaskDate: dayStr(1), newStatus: "contract_signed" }));
check("illegal status jump refused", ok(dBadStatus) === false || res(dBadStatus).ok === false, JSON.stringify(dBadStatus));
const [n3] = await sql`select (select count(*)::int from crm_activities where subject_id = ${S.waitOther.roleId} and kind = 'call') a, (select count(*)::int from crm_tasks where subject_id = ${S.waitOther.roleId} and title <> 'Overdue callback') t`;
check("refused debrief wrote nothing (no half-done state)", n3.a === 0 && n3.t === 0, JSON.stringify(n3));
check("reached with no notes refused", res(await act(() => actions.submitCallDebrief({ contactRoleId: S.waitOther.roleId, outcome: "reached", notes: "", nextStep: "", nextTaskDate: "", newStatus: "" }))).ok === false);
check("bad date refused", res(await act(() => actions.submitCallDebrief({ contactRoleId: S.waitOther.roleId, outcome: "voicemail", notes: "", nextStep: "", nextTaskDate: "2026-02-31", newStatus: "" }))).ok === false);
check("unknown outcome refused", res(await act(() => actions.submitCallDebrief({ contactRoleId: S.waitOther.roleId, outcome: "hung_up" as never, notes: "", nextStep: "", nextTaskDate: "", newStatus: "" }))).ok === false);
check("non-uuid role refused", res(await act(() => actions.submitCallDebrief({ contactRoleId: "nope", outcome: "voicemail", notes: "", nextStep: "", nextTaskDate: "", newStatus: "" }))).ok === false);

// ---------- org B attacks org A ----------
loginAs(B);
const att = await act(() => actions.submitCallDebrief({ contactRoleId: S.waitOther.roleId, outcome: "voicemail", notes: "pwned", nextStep: "pwn", nextTaskDate: dayStr(1), newStatus: "contacted" }));
check("org B cannot debrief org A's lead", res(att).ok === false && res(att).error === "Lead not found.", JSON.stringify(att));
const [n4] = await sql`select (select count(*)::int from crm_activities where subject_id = ${S.waitOther.roleId} and kind = 'call') a, (select count(*)::int from crm_tasks where subject_id = ${S.waitOther.roleId} and title = 'pwn') t, (select status from contact_roles where id = ${S.waitOther.roleId}) s`;
check("attack changed nothing in org A", n4.a === 0 && n4.t === 0 && n4.s === "new", JSON.stringify(n4));
// B debriefs its own lead fine; A cannot touch B's.
const own = await act(() => actions.submitCallDebrief({ contactRoleId: S.bLead.roleId, outcome: "voicemail", notes: "", nextStep: "", nextTaskDate: "", newStatus: "" }));
check("org B can debrief its own lead", res(own).ok === true);
loginAs(A);
const att2 = await act(() => actions.submitCallDebrief({ contactRoleId: S.bLead.roleId, outcome: "no_answer", notes: "", nextStep: "", nextTaskDate: "", newStatus: "contacted" }));
check("org A cannot debrief org B's lead", res(att2).ok === false && res(att2).error === "Lead not found.");
const [n5] = await sql`select count(*)::int n from crm_activities where subject_id = ${S.bLead.roleId} and actor_app_user_id = ${A.userId}`;
check("nothing leaked into org B timeline from A", n5.n === 0);

done();
