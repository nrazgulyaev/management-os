// How much one person does in a day: norms and days off, a full day of cleaning, cleanings during a stay,
// eight pools on one day, the warning to managers, two companies.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

const care = await import("../../src/features/villa-care/actions");
const { loadCareBoard } = await import("../../src/features/villa-care/board");
const plan = await import("../../src/features/operations/cleaning-plan");
const cleaning = await import("../../src/features/operations/cleaning-actions");
const { loadTeamWeek, warnAboutTeam } = await import("../../src/features/operations/team-week");
const { DEFAULT_NORMS } = await import("../../src/features/operations/workday-pure");
const { addDaysIso, baliDate } = await import("../../src/features/availability/villa-availability");
const { groupBy } = await import("../../src/lib/group-by");

await sql`insert into roles (key, name, description, is_system) values ('groundskeeper', 'Gardener', '', true) on conflict (key) do nothing`;
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const today = baliDate();
const d = (n: number) => addDaysIso(today, n);
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const A = await makeOrg("WNA", "management");
const B = await makeOrg("WNB", "management");
const H = await makeOrg("WNH", "management", ["housekeeper"]);
const person = async (org: string, name: string, role: string) => {
  const [u] = await sql`insert into app_users (email, full_name, organization_id) values (${`${name}-${tag}@example.test`}, ${name}, ${org}) returning id`;
  await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = ${role}`;
  return u.id as string;
};
const wayan = await person(A.orgId, "Wayan", "housekeeper");
const ketut = await person(A.orgId, "Ketut", "housekeeper");
const nyoman = await person(A.orgId, "Nyoman", "groundskeeper");
const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"wn" + tag}, 'Eternal', 'Bali') returning id`;
const V: string[] = [];
for (let i = 1; i <= 8; i++) V.push((await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), ${"E" + i}, ${"e" + i + tag}, ${"Eternal " + i}, 2, 'ready') returning id`)[0].id);
let n = 0;
const book = async (v: string, from: number, to: number) =>
  (await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount) values (${A.orgId}, ${v}, ${"WN" + tag + ++n}, 'confirmed', ${d(from)}, ${d(to)}, ${to - from}, 'USD', '1000') returning id`)[0].id as string;
const cleanings = (v: string) => sql`select id, status, assigned_to, scheduled_for::text as day, source, due_at, estimated_minutes as m from operation_tasks where villa_id = ${v} and category = 'housekeeping' order by created_at`;
const norms = (more = {}) => ({ ...DEFAULT_NORMS, ...more });
const none = { weekdays: [], awayFrom: null, awayTo: null };

// --- who may change it
loginAs(H);
check("a cleaner cannot change the norms", !(await care.saveWorkNormsAction({ norms: norms(), people: [] })).ok);
loginAs(B);
await care.saveWorkNormsAction({ norms: norms(), people: [{ id: wayan, ...none, weekdays: [1] }] });
check("another company cannot give our people days off", (await sql`select 1 from staff_days_off where user_id = ${wayan}`).length === 0);
loginAs(A);
const bad = await care.saveWorkNormsAction({ norms: norms({ opens: "08:00", closes: "08:30" }), people: [] });
check("a day without working hours is refused", !bad.ok, JSON.stringify(bad));

// --- a full day of cleaning: six departures tomorrow, one villa gets a guest the same day
for (let i = 0; i < 6; i++) await book(V[i], -3, 1);
await book(V[0], 1, 3);
await plan.applyCleaningPlan(A.orgId, d(1));
let pl = await plan.loadCleaningPlan(A.orgId, d(1));
const given = pl.tasks.filter((t) => t.cleanerId);
const perPerson = [wayan, ketut].map((id) => given.filter((t) => t.cleanerId === id).length);
check("two-bedroom villas take two hours", pl.tasks.every((t) => t.minutes === 120), JSON.stringify(pl.tasks.map((t) => t.minutes)));
check("each cleaner gets what fits between 11:00 and 16:00, the rest stays free", perPerson.join() === "2,2" && pl.tasks.length === 6, perPerson.join());
check("the villa with the guest is cleaned first and in time", pl.villas.find((v) => v.villaId === V[0])!.step.kind === "on_time");
const waiting = pl.villas.filter((v) => v.step.kind === "no_room");
check("two villas say that nobody has room", waiting.length === 2);

// --- move one
const w = (await cleanings(waiting[0].villaId))[0];
const moved = await cleaning.moveCleaningAction({ taskId: w.id });
const after = (await cleanings(waiting[0].villaId))[0];
check("it moves to the next day and gets a cleaner", moved.ok && after.day === d(2) && !!after.assigned_to, JSON.stringify([moved, after.day]));
pl = await plan.loadCleaningPlan(A.orgId, d(1));
check("the old day says so and makes no second task", pl.villas.find((v) => v.villaId === waiting[0].villaId)!.step.kind === "later");
await plan.applyCleaningPlan(A.orgId, d(1));
check("a new run leaves it there", (await cleanings(waiting[0].villaId)).length === 1 && (await cleanings(waiting[0].villaId))[0].day === d(2));

// --- the managers hear about it once
const told = () => sql`select title, body, payload->>'recipientRole' as role from notification_queue where organization_id = ${A.orgId} and template_key = 'team_load' order by created_at`;
await warnAboutTeam(A.orgId);
const first = await told();
await warnAboutTeam(A.orgId);
check("the managers are told once", first.length >= 2 && (await told()).length === first.length, first[0]?.title + " | " + first[0]?.body);
check("another company is not", (await sql`select 1 from notification_queue where organization_id = ${B.orgId} and template_key = 'team_load'`).length === 0);

// --- a day off
const off = weekday(d(4));
const saved = await care.saveWorkNormsAction({ norms: norms({ stayEveryDays: 2 }), people: [{ id: wayan, ...none, weekdays: [off] }, { id: ketut, weekdays: [], awayFrom: d(3), awayTo: d(5) }, { id: nyoman, ...none, weekdays: [off] }] });
check("norms and days off are saved", saved.ok, JSON.stringify(saved));
await book(V[6], 0, 4);
await book(V[6], 4, 6);
await plan.applyCleaningPlan(A.orgId, d(4));
pl = await plan.loadCleaningPlan(A.orgId, d(4));
check("with everybody off the villa goes to nobody", pl.villas.find((v) => v.villaId === V[6])!.step.kind === "no_room");
const refused = await cleaning.moveCleaningAction({ taskId: (await cleanings(V[6])).find((t) => t.day === d(4))!.id });
check("and cannot wait: a guest arrives", !refused.ok, JSON.stringify(refused));

// --- cleaning during a stay
await plan.applyCleaningPlan(A.orgId, d(2));
const mid = (await cleanings(V[6])).filter((t) => t.source === "preventive");
check("a guest who stays gets a cleaning every second day", mid.length === 1 && mid[0].day === d(2) && mid[0].m === 60 && !!mid[0].assigned_to, JSON.stringify(mid));
await sql`update operation_tasks set status = 'cancelled' where id = ${mid[0].id}`;
await plan.applyCleaningPlan(A.orgId, d(2));
check("a cancelled one does not come back", (await cleanings(V[6])).filter((t) => t.source === "preventive").length === 1);

// --- eight pools on one day, as they stand in production now
await care.saveCareRulesAction({
  ac: { everyDays: 30, minutes: 90, withGuests: false, villaIds: [] },
  pool: { everyDays: 4, minutes: 60, withGuests: true, villaIds: V },
  garden: { everyDays: 7, minutes: 60, withGuests: true, villaIds: V },
});
const poolDay = [8, 9, 10].map(d).find((x) => weekday(x) !== off)!;
const [type] = await sql`select id from operation_task_types where key = 'pool_check'`;
for (const v of V) await sql`insert into operation_tasks (organization_id, task_code, task_type_id, villa_id, project_id, title, category, source, status, assigned_to, scheduled_for, due_at, estimated_minutes) values (${A.orgId}, ${"WN-" + randomUUID().slice(0, 8)}, ${type.id}, ${v}, ${p.id}, 'Pool cleaning', 'maintenance', 'preventive', 'scheduled', ${nyoman}, ${poolDay}, ${poolDay + "T10:00:00+08:00"}, 60)`;
const board = () => loadCareBoard({ organizationId: A.orgId });
let b = await board();
check("four of eight pools do not fit", b.visits.filter((v) => v.clash?.why === "full").length === 4, JSON.stringify(b.visits.filter((v) => v.clash).map((v) => v.clash)));
loginAs(B);
check("another company cannot move them", !(await care.arrangeCareVisitsAction()).ok);
loginAs(A);
const arranged = await care.arrangeCareVisitsAction();
const pools = await sql`select scheduled_for::text as day, due_at, count(*) over (partition by scheduled_for)::int as n from operation_tasks where organization_id = ${A.orgId} and title = 'Pool cleaning' order by due_at`;
check("one press spreads them, no more than four a day", arranged.ok && arranged.moved === 4 && pools.length === 8 && pools.every((x) => x.n <= 4), JSON.stringify(pools.map((x) => x.day)));
check("no two at the same hour, none on the day off", new Set(pools.map((x) => +x.due_at)).size === 8 && pools.every((x) => weekday(x.day) !== off));
b = await board();
check("nothing is left to move", !b.visits.some((v) => v.clash));
const sugg = b.visits.filter((v) => v.state === "suggested");
const same = groupBy(b.visits.filter((v) => v.date > today), (v) => v.date);
check("suggestions keep to the norm and the day off", sugg.length > 30 && [...same].every(([day, list]) => weekday(day) !== off && list.filter((v) => v.kind === "pool").length <= 4 && list.filter((v) => v.kind === "garden").length <= 3));
const all = await care.planCareVisitsAction({ visits: sugg.filter((v) => v.date < d(14)).map((v) => ({ planId: v.planId!, date: v.date })) });
b = await board();
check("planned all at once, they still fit", all.ok && !b.visits.some((v) => v.clash) && b.visits.filter((v) => v.state === "planned").every((v) => v.assignee === "Nyoman"), JSON.stringify([all, b.visits.filter((v) => v.clash)]));

const week = await loadTeamWeek(A.orgId);
check("the week shows three people for seven days", week.people.length === 3 && week.people.every((x) => x.days.length === 7) && week.people.find((x) => x.id === nyoman)!.days.some((x) => x.off));
await done();
