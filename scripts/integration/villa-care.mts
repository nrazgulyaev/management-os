// Villa care in the bookings calendar: rules, suggested days, planning, moving, cancelling, two companies.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

const A = await import("../../src/features/villa-care/actions");
const { loadCareBoard } = await import("../../src/features/villa-care/board");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const M = await makeOrg("VCA", "management");
const O = await makeOrg("VCB", "management");
const H = await makeOrg("VCH", "management", ["housekeeper"]);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const villa = async (org: string, code: string) => {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${code.toLowerCase() + "p" + tag}, ${code}, 'Bali') returning id`;
  return (await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), ${code}, ${code.toLowerCase() + tag}, ${code}, 2, 'ready') returning id`)[0].id as string;
};
const [v1, v2, foreign] = [await villa(M.orgId, "C1"), await villa(M.orgId, "C2"), await villa(O.orgId, "X1")];
let n = 0;
const booking = (v: string, from: number, to: number) =>
  sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount) values (${M.orgId}, ${v}, ${"VC" + tag + ++n}, 'confirmed', ${day(from)}, ${day(to)}, ${to - from}, 'USD', '1000')`;
await booking(v1, 0, 12);

const rules = (ids: string[]) => ({
  ac: { everyDays: 30, minutes: 90, withGuests: false, villaIds: ids },
  pool: { everyDays: 4, minutes: 60, withGuests: true, villaIds: ids },
  garden: { everyDays: 7, minutes: 120, withGuests: true, villaIds: ids.slice(0, 1) },
});
const board = (org = M.orgId) => loadCareBoard({ organizationId: org });
const plans = (org = M.orgId) => sql`select villa_id, status, next_due_at from villa_maintenance_plans where organization_id = ${org}`;

// --- rules
loginAs(H);
check("a cleaner cannot change the rules", !(await A.saveCareRulesAction(rules([v1]))).ok);
loginAs(M);
check("before the rules nothing is suggested", !(await board()).setUp && (await board()).visits.length === 0);
const saved = await A.saveCareRulesAction(rules([v1, v2, foreign]));
check("rules are saved for own villas only", saved.ok && saved.villas === 2 && (await plans()).length === 5 && (await sql`select 1 from villa_maintenance_plans where villa_id = ${foreign}`).length === 0);
await A.saveCareRulesAction(rules([v1, v2]));
check("saving again adds no second plan", (await plans()).length === 5);

// --- suggestions
let b = await board();
const of = (v: string, kind: string, state = "suggested") => b.visits.filter((x) => x.villaId === v && x.kind === kind && x.state === state);
check("AC waits until the guests leave", of(v1, "ac")[0]?.date === day(12) && of(v1, "ac")[0].time === "11:00", JSON.stringify(of(v1, "ac")[0]));
check("the pool is cleaned during the stay", of(v1, "pool").some((x) => x.date < day(10)));

// --- planning
const first = of(v2, "ac")[0];
const pick = { planId: first.planId!, date: first.date };
const [one, two] = await Promise.all([A.planCareVisitsAction({ visits: [pick] }), A.planCareVisitsAction({ visits: [pick] })]);
check("two people planning the same visit make one task", [one, two].filter((r) => r.ok).length === 1);
const [task] = await sql`select id, title, category, source, status, scheduled_for::text as d, due_at, estimated_minutes as m from operation_tasks where organization_id = ${M.orgId}`;
check("the task has the day, the Bali hour and the length", task.title === "AC service" && task.source === "preventive" && task.d === first.date && +task.due_at === Date.parse(`${first.date}T${first.time}:00+08:00`) && task.m === 90, JSON.stringify(task));
check("planning does not close the villa for sale", (await sql`select 1 from villa_calendar_blocks where villa_id = ${v2}`).length === 0);
b = await board();
check("the visit is planned and the next one is a month away", of(v2, "ac", "planned").length === 1 && of(v2, "ac")[0].date > day(20));
const laterPool = of(v2, "pool")[1];
await A.planCareVisitsAction({ visits: [{ planId: laterPool.planId!, date: laterPool.date }] });
b = await board();
check("planning a later visit keeps the earlier one", of(v2, "pool")[0].date < laterPool.date && !of(v2, "pool").some((x) => x.date === laterPool.date));
check("a day nobody suggested is refused", !(await A.planCareVisitsAction({ visits: [{ planId: first.planId!, date: day(15) }] })).ok);

// --- a guest books over a planned visit
const off = Math.round((Date.parse(first.date) - Date.parse(day(0))) / 86_400_000);
await booking(v2, off - 1, off + 2);
b = await board();
const clash = of(v2, "ac", "planned")[0].clash;
check("a new booking over the visit is noticed", !!clash && clash !== "nowhere");
loginAs(O);
check("another company cannot move or cancel it", !(await A.moveCareVisitAction({ taskId: task.id })).ok && !(await A.cancelCareVisitAction({ taskId: task.id })).ok);
check("another company cannot plan it", !(await A.planCareVisitsAction({ visits: [{ planId: of(v1, "ac")[0].planId!, date: of(v1, "ac")[0].date }] })).ok);
loginAs(M);
const moved = await A.moveCareVisitAction({ taskId: task.id });
b = await board();
check("it moves to the offered day", moved.ok && clash !== "nowhere" && moved.date === clash!.to && !of(v2, "ac", "planned")[0].clash);
check("a cancelled visit is suggested again", (await A.cancelCareVisitAction({ taskId: task.id })).ok && ((b = await board()), of(v2, "ac")[0].date < day(14)) && of(v2, "ac", "planned").length === 0);
check("started work cannot be cancelled from the calendar", await (async () => {
  const p = of(v2, "pool", "planned")[0];
  await sql`update operation_tasks set status = 'in_progress' where id = ${p.taskId!}`;
  return !(await A.cancelCareVisitAction({ taskId: p.taskId! })).ok;
})());

// --- everything at once, and stopping
const all = b.visits.filter((x) => x.state === "suggested" && x.date < day(14)).map((x) => ({ planId: x.planId!, date: x.date }));
const bulk = await A.planCareVisitsAction({ visits: all });
b = await board();
check("all suggestions of a period are planned at once", bulk.ok && bulk.planned === all.length && !b.visits.some((x) => x.state === "suggested" && x.date < day(14)), JSON.stringify([bulk, all.length, b.visits.filter((x) => x.state === "suggested" && x.date < day(14))]));
await A.saveCareRulesAction({ ...rules([v1, v2]), pool: { ...rules([]).pool, villaIds: [v1] } });
b = await board();
check("a villa without the tick gets no more suggestions", of(v2, "pool").length === 0 && of(v1, "pool").length > 0);
await done();
