// Cleaning plan: bookings -> tasks -> cleaners, the front desk's orders, putting a villa first,
// the turnover board staying in step, and one company never touching another's.
// Run: env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//   DATABASE_URL=postgres://postgres@localhost:54329/clean \
//   npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/cleaning-plan.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, fd, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("ClA", "management");
const B = await makeOrg("ClB", "management");
const plan = await import("../../src/features/operations/cleaning-plan");
const actions = await import("../../src/features/operations/cleaning-actions");
const ops = await import("../../src/features/operations/actions");
const { addDaysIso, baliDate } = await import("../../src/features/availability/villa-availability");
const { baliInstant } = await import("../../src/features/guest-journey/rules-pure");

// Tomorrow, so the hour this runs at changes nothing.
const day = addDaysIso(baliDate(), 1);
const next = addDaysIso(day, 1);

async function staff(org: string, name: string, role: string) {
  const authId = randomUUID();
  await sql`insert into auth.users (id) values (${authId})`;
  const [u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${authId}, ${`${name}-${tag}@example.test`.toLowerCase()}, ${name}, ${org}) returning id`;
  await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = ${role}`;
  return { orgId: org, userId: u.id as string, authId, email: `${name}-${tag}@example.test`.toLowerCase() };
}
async function villas(org: string, codes: string[]) {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"cl" + randomUUID().slice(0, 8)}, 'Cleaning', 'Berawa') returning id`;
    const out: Record<string, string> = {};
    for (const c of codes) {
      const [v] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${p.id}, ${c.toLowerCase() + randomUUID().slice(0, 8)}, ${c}, ${randomUUID()}) returning id`;
      out[c] = v.id;
    }
    return out;
  });
}
async function stay(org: string, villaId: string, from: string, to: string, status = "confirmed") {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [g] = await tx`insert into guests (organization_id, full_name) values (${org}, 'Ann Berg') returning id`;
    const [b] = await tx`insert into bookings (organization_id, booking_code, villa_id, guest_id, check_in, check_out, status, nights, gross_amount)
      select ${org}, ${"CL" + randomUUID().slice(0, 8)}, v.id, ${g.id}, ${from}::date, ${to}::date, ${status}, ${to}::date - ${from}::date, 100 from villas v where v.id = ${villaId} returning id`;
    return b.id as string;
  });
}
const tasksOf = (villaId: string) =>
  sql`select o.*, o.scheduled_for::text as day, (select count(*)::int from task_checklist_items i join task_checklists c on c.id = i.checklist_id where c.task_id = o.id) as items
        from operation_tasks o where villa_id = ${villaId} and category = 'housekeeping' order by created_at`;

const V = await villas(A.orgId, ["K1", "K2", "K3", "K4", "K5"]);
const W = await villas(B.orgId, ["Z1"]);
const wayan = await staff(A.orgId, "Wayan", "housekeeper");
const ketut = await staff(A.orgId, "Ketut", "housekeeper");
const desk = await staff(A.orgId, "Desk", "concierge");
const foreign = await staff(B.orgId, "Foreign", "housekeeper");

const b1 = await stay(A.orgId, V.K1, addDaysIso(day, -3), day);
await stay(A.orgId, V.K1, day, addDaysIso(day, 2));
const b2 = await stay(A.orgId, V.K2, addDaysIso(day, -2), day);
const bz = await stay(B.orgId, W.Z1, addDaysIso(day, -2), day);

// The plan makes the missing tasks, gives them out and adds the checklist.
const first = await plan.applyCleaningPlan(A.orgId, day);
let [t1] = await tasksOf(V.K1);
let [t2] = await tasksOf(V.K2);
check("a task for each departure, both given out", first.given === 2 && !!t1?.assigned_to && !!t2?.assigned_to, JSON.stringify(first));
check("two cleaners share the villas", t1.assigned_to !== t2.assigned_to);
check("each has a checklist with photos", t1.items > 10 && t2.items === t1.items, `${t1.items}`);
check("planned to end after the guest leaves", new Date(t1.due_at).getTime() - t1.estimated_minutes * 60_000 === baliInstant(day, "11:00").getTime(), String(t1.due_at));
check("the cleaner is told", (await sql`select 1 from notification_queue where organization_id = ${A.orgId} and recipient_id = ${t1.assigned_to} and template_key = 'cleaning_assigned'`).length > 0);
check("the other company is untouched", (await tasksOf(W.Z1)).length === 0);
const again = await plan.applyCleaningPlan(A.orgId, day);
check("a second run changes nothing", again.given === 0 && again.moved === 0 && (await tasksOf(V.K1)).length === 1, JSON.stringify(again));

// The guest names a later time.
await sql`insert into booking_stay_events (organization_id, booking_id, event_type, event_at) values (${A.orgId}, ${b1}, 'expected_checkout_updated', ${baliInstant(day, "12:30")})`;
const later = await plan.applyCleaningPlan(A.orgId, day);
[t1] = await tasksOf(V.K1);
check("a later departure moves the cleaning", later.moved === 1 && new Date(t1.due_at).getTime() - t1.estimated_minutes * 60_000 === baliInstant(day, "12:30").getTime());
let p = await plan.loadCleaningPlan(A.orgId, day);
check("and the villa is late for the next guest", p.villas.find((v) => v.villaCode === "K1")?.step.kind === "late");

// The stay gets longer; another is cancelled.
await sql`update bookings set check_out = ${next}::date where id = ${b2}`;
await plan.applyCleaningPlan(A.orgId, day);
[t2] = await tasksOf(V.K2);
check("a longer stay takes its cleaning along", t2.day === next, t2.day);
await sql`update bookings set status = 'cancelled' where id = ${b2}`;
await plan.applyCleaningPlan(A.orgId, day);
[t2] = await tasksOf(V.K2);
check("a cancelled stay cancels its cleaning", t2.status === "cancelled");

// Orders from the front desk.
loginAs(desk);
const order = await act(() => actions.orderCleaningAction({ villaId: V.K3, day, note: "Sand on the terrace" }));
const [t3] = await tasksOf(V.K3);
check("the front desk orders a cleaning and a cleaner has it", order.result?.ok === true && !!t3?.assigned_to && t3.items > 10 && t3.description === "Sand on the terrace", JSON.stringify(order));
const pick = await act(() => actions.cleanerChoicesAction({ taskId: t3.id }));
check("but does not choose the person", !!pick.error, JSON.stringify(pick));
const steal = await act(() => actions.orderCleaningAction({ villaId: W.Z1, day }));
check("and cannot order in another company", steal.result?.ok === false);

// A manager puts one villa first.
loginAs(A);
await sql`update operation_tasks set assigned_to = ${wayan.userId} where id in (${t1.id}, ${t3.id})`;
await sql`update app_users set status = 'suspended' where id = ${ketut.userId}`;
const order4 = await act(() => actions.orderCleaningAction({ villaId: V.K4, day }));
let [t4] = await tasksOf(V.K4);
const choices = await act(() => actions.cleanerChoicesAction({ taskId: t4.id }));
const w = choices.result?.ok ? choices.result.choices.find((c) => c.cleanerId === wayan.userId) : undefined;
check("the choice shows how full the day is", order4.result?.ok === true && w?.villas === 2 && w.first.moved.length > 0, JSON.stringify(w ?? choices));
const gave = await act(() => actions.giveCleaningAction({ taskId: t4.id, cleanerId: wayan.userId, first: true }));
[t4] = await tasksOf(V.K4);
const [t3b] = await tasksOf(V.K3);
check(
  "putting it first gives it the first hour and moves the rest",
  gave.result?.ok === true && t4.priority === "urgent" && new Date(t4.due_at).getTime() - t4.estimated_minutes * 60_000 === baliInstant(day, "08:00").getTime() && new Date(t3b.due_at) > new Date(t4.due_at),
  JSON.stringify(gave),
);
const outsider = await act(() => actions.giveCleaningAction({ taskId: t4.id, cleanerId: foreign.userId, first: false }));
check("a cleaner of another company cannot be picked", outsider.result?.ok === false);
loginAs(B);
const spy = await act(() => actions.cleanerChoicesAction({ taskId: t4.id }));
check("another company cannot see the task", spy.result?.ok === false);

// The board and the villa's state follow the work.
loginAs(A);
await sql`insert into turnovers (villa_id, turnover_date, status) values (${V.K4}, ${day}::date, 'todo')`;
await sql`insert into villa_readiness_states (villa_id, readiness_status, organization_id) values (${V.K4}, 'dirty', ${A.orgId})`;
await act(() => ops.updateOperationTaskStatusAction(null, fd({ id: t4.id, status: "in_progress" })));
let [row] = await sql`select status, assignee_user_id from turnovers where villa_id = ${V.K4}`;
check("starting shows on the board with the cleaner", row.status === "in-progress" && row.assignee_user_id === wayan.userId, JSON.stringify(row));
await act(() => ops.updateOperationTaskStatusAction(null, fd({ id: t4.id, status: "completed" })));
[row] = await sql`select status from turnovers where villa_id = ${V.K4}`;
const [flag] = await sql`select readiness_status from villa_readiness_states where villa_id = ${V.K4} and effective_to is null`;
check("finishing marks the board done", row.status === "done", row.status);
check("tomorrow's cleaning does not free the villa today", flag.readiness_status === "dirty", flag.readiness_status);
await sql`update operation_tasks set scheduled_for = ${baliDate()}::date where id = ${t4.id}`;
await plan.afterCleaningChange(A.orgId, t4.id);
const [now] = await sql`select readiness_status from villa_readiness_states where villa_id = ${V.K4} and effective_to is null`;
check("today's does", now.readiness_status === "ready", now.readiness_status);

p = await plan.loadCleaningPlan(A.orgId, day);
const [arriving] = await sql`select id from bookings where villa_id = ${V.K1} and check_in = ${day}::date`;
const instead = await plan.villasInstead(A.orgId, [arriving.id]);
check("free villas are offered instead, never the same one", (instead[arriving.id] ?? []).length > 0 && !instead[arriving.id].includes("K1") && !instead[arriving.id].includes("Z1"), JSON.stringify(instead));

// The cleaner's phone: a line with a problem, stopping, going on, and photos before the finish.
const [t1b] = await tasksOf(V.K1);
await sql`update operation_tasks set assigned_to = ${wayan.userId}, status = 'scheduled' where id = ${t1b.id}`;
const lines = await sql`select i.id, i.photo_required, i.checklist_id from task_checklist_items i join task_checklists c on c.id = i.checklist_id where c.task_id = ${t1b.id} order by i.sort_order`;
const problem = (input: Parameters<typeof actions.reportCleaningProblemAction>[0]) => act(() => actions.reportCleaningProblemAction(input));
const told = async () => Number((await sql`select count(*) n from notification_queue where organization_id = ${A.orgId} and template_key = 'cleaning_problem'`)[0].n);
const statusOf = async () => (await sql`select status from operation_tasks where id = ${t1b.id}`)[0].status;

loginAs(foreign);
check("another company cannot report on the task", (await problem({ taskId: t1b.id, reason: "Broken" })).result?.ok === false);
loginAs(wayan);
const notMine = await sql`select id from operation_tasks where organization_id = ${A.orgId} and assigned_to is distinct from ${wayan.userId} limit 1`;
if (notMine[0]) check("a cleaner cannot report on somebody else's task", (await problem({ taskId: notMine[0].id, reason: "Broken" })).result?.ok === false);
check("a problem needs words", (await problem({ taskId: t1b.id, reason: "" })).result?.ok === false);
const stop = await problem({ taskId: t1b.id, reason: "The guest is still inside", text: "" });
check("stopping blocks the task and tells the managers", stop.result?.ok === true && (await statusOf()) === "blocked" && (await told()) === 3, `${JSON.stringify(stop)} ${await statusOf()} ${await told()}`);
await act(() => ops.updateOperationTaskStatusAction(null, fd({ id: t1b.id, status: "in_progress" })));
check("the cleaner can go on", (await statusOf()) === "in_progress", await statusOf());
await problem({ taskId: t1b.id, itemId: lines[1].id, reason: "Broken", text: "Lamp" });
const [bad] = await sql`select status, notes from task_checklist_items where id = ${lines[1].id}`;
check("a problem on a line stays on the line", bad.status === "failed" && /Lamp/.test(bad.notes) && (await told()) === 6, JSON.stringify(bad));
for (const l of lines) if (l.id !== lines[1].id) await act(() => ops.updateChecklistItemAction(null, fd({ itemId: l.id, status: "done" })));
const early = await act(() => ops.completeChecklistAction(null, fd({ checklistId: lines[0].checklist_id })));
check("no finish without the photos", early.result?.ok === false && (await statusOf()) === "in_progress", JSON.stringify(early));
for (const l of lines.filter((x) => x.photo_required))
  await sql`insert into task_attachments (checklist_item_id, storage_bucket, storage_path, file_name, mime_type, upload_status) values (${l.id}, 'operation-attachments', ${`t/${l.id}.jpg`}, 'photo.jpg', 'image/jpeg', 'uploaded')`;
const finish = await act(() => ops.completeChecklistAction(null, fd({ checklistId: lines[0].checklist_id })));
check("with the photos it goes to the check", finish.result?.ok === true && (await statusOf()) === "needs_review", `${JSON.stringify(finish)} ${await statusOf()}`);
void bz;
await done();
