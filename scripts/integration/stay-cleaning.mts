// Cleaning while somebody lives in the villa: guests every day, an owner every second day, the hour
// they choose, "not needed", the cleaning after an owner, two companies.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

const care = await import("../../src/features/villa-care/actions");
const plan = await import("../../src/features/operations/cleaning-plan");
const own = await import("../../src/features/operations/stay-cleaning");
const { chooseGuestCleaningAction, chooseOwnerCleaningAction } = await import("../../src/features/operations/stay-cleaning-actions");
const { DEFAULT_NORMS } = await import("../../src/features/operations/workday-pure");
const { addDaysIso, baliDate } = await import("../../src/features/availability/villa-availability");
const today = baliDate();
const d = (n: number) => addDaysIso(today, n);

const A = await makeOrg("SCA", "management");
const B = await makeOrg("SCB", "management");
const person = async (name: string) => {
  const [u] = await sql`insert into app_users (email, full_name, organization_id) values (${`${name}-${tag}@example.test`}, ${name}, ${A.orgId}) returning id`;
  await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = 'housekeeper'`;
  return u.id as string;
};
await person("Wayan");
await person("Ketut");
const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"sc" + tag}, 'Eternal', 'Bali') returning id`;
const villa = async (n: number) =>
  (await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), ${"S" + n}, ${"s" + n + tag}, ${"Stay " + n}, 2, 'ready') returning id`)[0].id as string;
const [g, o, e] = [await villa(1), await villa(2), await villa(3)];
const book = async (v: string, from: number, to: number) =>
  (await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount) values (${A.orgId}, ${v}, ${"SC" + tag + v.slice(0, 4) + to}, 'checked_in', ${d(from)}, ${d(to)}, ${to - from}, 'USD', '1000') returning id`)[0].id as string;
const [owner] = await sql`insert into owners (legal_name, display_name, email, organization_id) values ('Owner', 'Owner', ${`o-${tag}@example.test`}, ${A.orgId}) returning id`;
const ownerStay = async (v: string, from: number, to: number) =>
  (await sql`insert into owner_stay_requests (owner_id, villa_id, project_id, organization_id, requested_start, requested_end, status) values (${owner.id}, ${v}, ${p.id}, ${A.orgId}, ${d(from)}, ${d(to)}, 'approved') returning id`)[0].id as string;
const tasks = (v: string) => sql`select id, title, status, assigned_to, scheduled_for::text as day, due_at, estimated_minutes as m from operation_tasks where villa_id = ${v} order by scheduled_for, created_at`;
const live = async (v: string, day: string) => (await tasks(v)).filter((t) => t.day === day && t.status !== "cancelled");
const hhmm = (x: Date) => new Date(+x + 8 * 3600_000).toISOString().slice(11, 16);

const b = await book(g, 0, 4);
const s = await ownerStay(o, 0, 5);
await ownerStay(e, -2, 1);
const guest = { ref: { bookingId: b }, organizationId: A.orgId, villaId: g, checkIn: d(0), checkOut: d(4) };
const ownerRef = { ref: { ownerStayId: s }, organizationId: A.orgId, villaId: o, checkIn: d(0), checkOut: d(5) };
loginAs(A);
const run = async () => { for (let i = 1; i <= 4; i++) await plan.applyCleaningPlan(A.orgId, d(i)); };

await run();
check("without a rhythm nobody is cleaned during a stay", (await tasks(g)).filter((t) => t.title === plan.STAY_CLEANING).length === 0 && (await tasks(o)).length === 0 && (await own.loadStayCleanings(guest)).length === 0);
check("the villa an owner has left is cleaned as after a guest", (await live(e, d(1))).length === 1 && (await live(e, d(1)))[0].m === 120 && !!(await live(e, d(1)))[0].assigned_to, JSON.stringify(await tasks(e)));

check("the rhythms are saved", (await care.saveWorkNormsAction({ norms: { ...DEFAULT_NORMS, stayEveryDays: 1, ownerStayEveryDays: 2 }, people: [] })).ok);
await run();
await run();
const days = async (v: string) => (await tasks(v)).filter((t) => t.title === plan.STAY_CLEANING).map((t) => t.day).join();
check("a guest gets one every day, the check-out day aside", (await days(g)) === [d(1), d(2), d(3)].join(), await days(g));
check("an owner every second day", (await days(o)) === [d(2), d(4)].join(), await days(o));

let offer = await own.loadStayCleanings(guest);
check("the guest sees the next two with the hour", offer.length === 2 && offer[0].day === d(1) && !!offer[0].start && offer[0].hours.length > 3, JSON.stringify(offer));
check("the owner too", (await own.loadStayCleanings(ownerRef)).map((x) => x.day).join() === [d(2), d(4)].join());

check("the guest chooses an hour", (await own.chooseStayCleaning(guest, d(1), "14:00", null)).ok);
let t = (await live(g, d(1)))[0];
check("the cleaner comes then", hhmm(new Date(+t.due_at - t.m * 60_000)) >= "14:00" && (await own.loadStayCleanings(guest))[0].from === "14:00", hhmm(t.due_at));
check("an hour that is not offered is refused", !(await own.chooseStayCleaning(guest, d(1), "03:00", null)).ok && !(await own.chooseStayCleaning(guest, d(9), "any", null)).ok);

check("the guest does without it", (await own.chooseStayCleaning(guest, d(1), "skip", null)).ok);
await run();
offer = await own.loadStayCleanings(guest);
check("the task is gone and does not come back", (await live(g, d(1))).length === 0 && offer[0].state === "skipped", JSON.stringify(offer[0]));
check("and wants it after all", (await own.chooseStayCleaning(guest, d(1), "any", null)).ok && (await live(g, d(1))).length === 1);

t = (await live(g, d(1)))[0];
await sql`update operation_tasks set status = 'in_progress', started_at = now() where id = ${t.id}`;
check("a cleaning under way cannot be called off", !(await own.chooseStayCleaning(guest, d(1), "skip", null)).ok && (await live(g, d(1))).length === 1);
const [off] = await live(g, d(2));
await sql`update operation_tasks set status = 'cancelled' where id = ${off.id}`;
await run();
check("one the manager cancelled does not come back", (await live(g, d(2))).length === 0);

await sql`update bookings set check_out = ${d(3)} where id = ${b}`;
await run();
check("a shorter stay loses its last cleaning", (await live(g, d(3))).filter((x) => x.title === plan.STAY_CLEANING).length === 0, JSON.stringify(await live(g, d(3))));
await sql`update owner_stay_requests set status = 'cancelled' where id = ${s}`;
await run();
check("a cancelled owner's stay loses all", (await tasks(o)).every((x) => x.status === "cancelled"));

// The guest before was never marked as gone.
const f = await villa(4);
await book(f, -5, -1);
const fb = await book(f, -1, 3);
await run();
check("an earlier guest nobody checked out does not cost the next one their cleanings", (await days(f)) === [d(1), d(2)].join() && (await live(f, d(1)))[0].m === 60 && hhmm(new Date(+(await live(f, d(1)))[0].due_at - 60 * 60_000)) >= "09:00", JSON.stringify([fb, await tasks(f)]));

const bad = await chooseGuestCleaningAction({ token: "x".repeat(32), day: d(1), choice: "skip" });
check("a wrong link opens nothing", !bad.ok);
loginAs(B);
check("nor does somebody who is not the owner", !(await chooseOwnerCleaningAction({ stayId: s, day: d(2), choice: "skip" }).catch(() => ({ ok: false }))).ok);
await done();
