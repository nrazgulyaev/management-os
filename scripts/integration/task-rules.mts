// Rules that make tasks from bookings, on a THROWAWAY local Postgres: who may
// change them, when a task is due, and one cleaning per check-out.
// Run like cleaning-plan.mts.
import { sql, check, done, makeOrg, loginAs, fd, act, tag } from "./_harness/world.mts";

const rules = await import("../../src/features/booking-automation/actions");
const auto = await import("../../src/features/booking-automation/services");
const plan = await import("../../src/features/operations/cleaning-plan");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const A = await makeOrg("TRA", "management");
const B = await makeOrg("TRB", "management");
const helper = await makeOrg("TRC", "management", ["housekeeper"]);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const villa = async (org: string, code: string) => {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${code + "p" + tag}, ${code}, 'Uluwatu') returning id`;
  const [v] = await sql`insert into villas (project_id, unit_code, name, slug, asset_type_id) values (${p.id}, ${code + tag}, ${code}, ${(code + tag).toLowerCase()}, (select id from asset_types limit 1)) returning id, project_id`;
  return v;
};
const v1 = await villa(A.orgId, "TR1");
const v2 = await villa(A.orgId, "TR2");
const vb = await villa(B.orgId, "TRB");
let n = 0;
const booking = async (v: string, from: number, to: number, status = "confirmed", org = A.orgId) =>
  (await sql`insert into bookings (organization_id, booking_code, villa_id, check_in, check_out, nights, gross_amount, status) values (${org}, ${`TR${++n}${tag}`}, ${v}, ${day(from)}, ${day(to)}, ${to - from}, 100, ${status}) returning id`)[0].id as string;
const tasksOf = (b: string) => sql`select id, title, category, status, scheduled_for::text as d, due_at, assigned_to, priority from operation_tasks where booking_id = ${b} order by category, scheduled_for`;
const cleanings = async (v: string, d: string) => (await sql`select 1 from operation_tasks where villa_id = ${v} and category = 'housekeeping' and status <> 'cancelled' and scheduled_for = ${d}`).length;
const base = { name: "Water and fruit", kind: "concierge", anchor: "check-in", side: "before", amount: "1", unit: "days", priority: "high", place: "", checklistKey: "", assignedTo: "" } as const;
const save = async (o: object) => (await act(() => rules.saveTaskRuleAction({ ...base, ...o }))).result as { ok: boolean; error?: string } | undefined;
const ruleRow = async (name: string) => (await sql`select * from booking_automation_rules where organization_id = ${A.orgId} and rule_name = ${name}`)[0];

loginAs(A);
await rules.seedDefaultBookingAutomationRulesAction(null, new FormData());
const b1 = await booking(v1.id, 5, 8);
await auto.runBookingAutomationForBooking(b1);
let t = await tasksOf(b1);
check("the usual rules still make a cleaning and a check", t.length === 2 && t[0].d === day(8) && t[1].d === day(5));

// ---- own rules ----
check("a new rule is saved", (await save({}))?.ok === true);
const water = await ruleRow("Water and fruit");
await auto.runBookingAutomationForBooking(b1);
t = (await tasksOf(b1)).filter((x) => x.category === "guest_request");
check("it makes its task a day before the arrival", t.length === 1 && t[0].d === day(4) && t[0].priority === "high" && t[0].title.startsWith("Water and fruit · TR1"));
await auto.runBookingAutomationForBooking(b1);
check("and only once", (await tasksOf(b1)).length === 3);
check("a rule for a villa of another company is refused", (await save({ place: `v:${vb.id}` }))?.ok === false);
check("so is a person of another company", (await save({ assignedTo: helper.userId }))?.ok === false);

const cleaning = await ruleRow("Checkout cleaning");
check("the usual cleaning is changed", (await save({ id: cleaning.id, name: "Big cleaning", kind: "housekeeping", anchor: "check-out", side: "after", amount: "2", unit: "hours", priority: "normal", checklistKey: cleaning.checklist_template_key ?? "" }))?.ok === true);
const changed = await ruleRow("Big cleaning");
check("and stays the same rule", changed.id === cleaning.id && changed.due_offset_minutes === 120 && changed.trigger_event === "checkout_due" && changed.task_type_key === cleaning.task_type_key);

loginAs(B);
check("another company cannot change it", (await save({ id: cleaning.id }))?.ok === false && (await ruleRow("Big cleaning")).due_offset_minutes === 120);
check("nor remove it", ((await act(() => rules.removeTaskRuleAction(cleaning.id))).result as { ok: boolean }).ok === false);
loginAs(helper);
check("a cleaner cannot make rules", (await save({}))?.ok !== true);
loginAs(A);

// ---- one cleaning per check-out ----
await save({ name: "Villa cleaning", kind: "housekeeping", anchor: "check-out", side: "after", amount: "1", unit: "days", place: `v:${v1.id}` });
const b2 = await booking(v1.id, 10, 12);
await auto.runBookingAutomationForBooking(b2);
t = (await tasksOf(b2)).filter((x) => x.category === "housekeeping");
check("the villa's own cleaning rule wins over the common one", t.length === 1 && t[0].title.startsWith("Villa cleaning") && t[0].d === day(13));
await auto.runBookingAutomationForBooking(b1);
check("a later rule adds no second cleaning to a check-out", (await tasksOf(b1)).filter((x) => x.category === "housekeeping").length === 1);
const [byHand] = await sql`insert into operation_tasks (organization_id, task_code, title, category, source, villa_id, scheduled_for, status) values (${A.orgId}, ${"HAND" + tag}, 'By hand', 'housekeeping', 'manual', ${v2.id}, ${day(9)}, 'open') returning id`;
const b3 = await booking(v2.id, 6, 9);
await auto.runBookingAutomationForBooking(b3);
check("nor to a cleaning ordered by hand", (await cleanings(v2.id, day(9))) === 1);
await sql`update operation_tasks set status = 'cancelled' where id = ${byHand.id}`;
await auto.runBookingAutomationForBooking(b3);
check("if that one is cancelled, the booking gets its own", (await cleanings(v2.id, day(9))) === 1);
const b4 = await booking(v2.id, 14, 16);
await Promise.all([1, 2, 3, 4].map(() => auto.runBookingAutomationForBooking(b4)));
check("four runs at once make one cleaning", (await cleanings(v2.id, day(16))) === 1);
const b5 = await booking(v2.id, -2, 0, "checked_in");
await plan.applyCleaningPlan(A.orgId);
await auto.runBookingAutomationForBooking(b5);
await plan.applyCleaningPlan(A.orgId);
check("the cleaning schedule and the rule make one cleaning today", (await cleanings(v2.id, day(0))) === 1);
check("nothing is made for days that are over", (await tasksOf(b5)).every((x) => x.d >= day(0)));

// ---- a cleaning counted from the arrival ----
await save({ name: "Freshen up", kind: "housekeeping", anchor: "check-in", side: "before", amount: "3", unit: "hours", place: `v:${v2.id}` });
const b6 = await booking(v2.id, 20, 24);
await auto.runBookingAutomationForBooking(b6);
await plan.applyCleaningPlan(A.orgId);
t = (await tasksOf(b6)).filter((x) => x.category === "housekeeping");
check("the schedule leaves it on the arrival day", t.length === 2 && t[0].d === day(20) && t[1].d === day(24), t.map((x) => x.d).join());

// ---- pause, remove, start again, all bookings ahead ----
await rules.setBookingAutomationRuleStatusAction(null, fd({ id: water.id, on: "false" }));
const b7 = await booking(v1.id, 30, 32);
const old = await booking(v1.id, -9, -6, "checked_out");
const off = await booking(v1.id, 34, 36, "cancelled");
await rules.runBookingAutomationForUpcomingBookingsAction(null, new FormData());
check("a paused rule makes nothing", !(await tasksOf(b7)).some((x) => x.category === "guest_request") && (await tasksOf(b7)).length === 2);
check("old and cancelled bookings get nothing", (await tasksOf(old)).length === 0 && (await tasksOf(off)).length === 0);
for (const r of await auto.listBookingAutomationRules()) await rules.removeTaskRuleAction(r.id);
check("removed rules leave the list, their tasks stay", (await auto.listBookingAutomationRules()).length === 0 && (await tasksOf(b7)).length === 2);
const b8 = await booking(v1.id, 40, 42);
await auto.runBookingAutomationForBooking(b8);
check("they do not come back with the next booking", (await tasksOf(b8)).length === 0);
await rules.seedDefaultBookingAutomationRulesAction(null, new FormData());
check("the button brings the usual ones back", (await auto.listBookingAutomationRules()).length === 2);
await done();
