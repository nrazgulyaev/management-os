// The manager's desk on a THROWAWAY local Postgres (with 0252): a seeded Bali
// morning read at 00:30 (still "yesterday" in UTC), ordering, links, in-place
// actions, a failing reader, roles, and a second company.
import { sql, check, done, makeOrg, loginAs, act, fd, tag, type World } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;
delete (BigInt.prototype as { toJSON?: unknown }).toJSON;

const { baliDate, addDaysIso } = await import("../../src/features/availability/villa-availability");
const D = baliDate();
const day = (n: number) => addDaysIso(D, n);
/** 00:30 in Bali on day D. */
const now = new Date(`${D}T00:30:00+08:00`);
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

async function seed(w: World, x: string) {
  const ids: Record<string, string> = {};
  await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${w.orgId}, ${"dk" + x + tag}, ${"Desk " + x}, 'Canggu') returning id`;
  const villa = async (code: string) =>
    (ids[code] = (await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, status)
      values (${p.id}, (select id from asset_types limit 1), ${code + x}, ${(code + x).toLowerCase() + tag}, ${code + x}, 'ready') returning id`)[0].id);
  const guest = async (name: string) => (await sql`insert into guests (organization_id, full_name) values (${w.orgId}, ${name}) returning id`)[0].id as string;
  const channel = async (type: string) =>
    (await sql`insert into booking_channels (key, name, type) values (${type + x + Math.random().toString(36).slice(2, 8)}, ${type}, ${type}) returning id`)[0].id as string;
  const direct = await channel("direct");
  const ota = await channel("ota");
  const book = async (key: string, v: string, from: number, to: number, status: string, name: string, ch = ota) =>
    (ids[key] = (await sql`insert into bookings (organization_id, villa_id, guest_id, channel_id, booking_code, status, check_in, check_out, nights, gross_amount, currency)
      values (${w.orgId}, ${ids[v]}, ${await guest(name)}, ${ch}, ${key + x + tag}, ${status}, ${day(from)}, ${day(to)}, ${to - from}, 1500, 'USD') returning id`)[0].id);
  const task = async (key: string, v: string, booking: string | null, when: number, status: string) =>
    (ids[key] = (await sql`insert into operation_tasks (organization_id, task_code, villa_id, booking_id, title, category, status, scheduled_for, due_at)
      values (${w.orgId}, ${key + x + tag}, ${ids[v]}, ${booking ? ids[booking] : null}, 'Check-out cleaning', 'housekeeping', ${status}, ${day(when)}, ${day(when) + "T11:00:00+08:00"}) returning id`)[0].id);

  // LATE: guest left yesterday, cleaning still open, new guest arrives today.
  await villa("LATE");
  await book("left", "LATE", -3, -1, "checked_out", "Old Guest " + x);
  await task("tLate", "LATE", "left", -1, "open");
  await book("arrLate", "LATE", 0, 3, "confirmed", "Emma Walker " + x);
  // READY: cleaned yesterday, arrival today.
  await villa("READY");
  await book("arrReady", "READY", 0, 2, "confirmed", "Noah Berg " + x);
  await task("tReady", "READY", null, 0, "completed");
  // OUT: check-out today, nobody planned the cleaning.
  await villa("OUT");
  await book("dep", "OUT", -4, 0, "checked_in", "Ana Lima " + x);
  // OVER: should have left yesterday, never checked out; cleaning waits.
  await villa("OVER");
  await book("over", "OVER", -5, -1, "checked_in", "Kai Over " + x);
  await task("tOver", "OVER", "over", -1, "scheduled");
  // PAY: confirmed direct booking, not paid, arrives in two days.
  await villa("PAY");
  await book("unpaid", "PAY", 2, 6, "confirmed", "Lee Unpaid " + x, direct);
  // A guest nobody answered.
  ids.thread = (await sql`insert into conversation_threads (organization_id, status, primary_channel, subject, last_message_at, last_inbound_at)
    values (${w.orgId}, 'active', 'whatsapp', ${"Where is the key " + x}, ${hoursAgo(5)}, ${hoursAgo(5)}) returning id`)[0].id;
  await sql`insert into conversation_messages (organization_id, thread_id, channel, direction, content_text, received_at)
    values (${w.orgId}, ${ids.thread}, 'whatsapp', 'inbound', ${"Where do I find the key? " + x}, ${hoursAgo(5)})`;
  // A platform booking that does not fit, a calendar clash and two channel alerts.
  const [conn] = await sql`insert into channel_connections (organization_id, villa_id, channel, external_property_id, status)
    values (${w.orgId}, ${ids.PAY}, 'airbnb', ${"ext" + x + tag}, 'active') returning id`;
  ids.conflict = (await sql`insert into channel_reservations (organization_id, channel_connection_id, external_reservation_id, reservation_created_at, raw_payload, check_in, check_out, currency, guest_first_name, conflict_pending, conflict_with_booking_id)
    values (${w.orgId}, ${conn.id}, ${"HM" + x + tag}, now(), '{}', ${day(3)}, ${day(5)}, 'USD', ${"Clash " + x}, true, ${ids.unpaid}) returning id`)[0].id;
  await sql`insert into booking_conflicts (organization_id, villa_id, booking_id, conflict_type, description, status)
    values (${w.orgId}, ${ids.PAY}, ${ids.unpaid}, 'overlap', ${"Calendar link overlaps " + x}, 'open')`;
  await sql`insert into channel_alerts (organization_id, villa_id, channel, kind, dedupe_key, title, detail)
    values (${w.orgId}, ${ids.PAY}, 'airbnb', 'disconnected', ${"d" + x + tag}, 'Airbnb signed out', 'Sign in again.'),
           (${w.orgId}, ${ids.PAY}, 'airbnb', 'double_booking', ${"b" + x + tag}, 'Two bookings for the same nights', 'Decide which one stays.')`;
  return ids;
}

const A = await makeOrg("DeskA", "management");
const B = await makeOrg("DeskB", "management");
const a = await seed(A, "A");
const b = await seed(B, "B");
const [hk] = await sql`insert into auth.users (id) values (gen_random_uuid()) returning id`;
const [cleaner] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id)
  values (${hk.id}, ${"hk" + tag + "@example.test"}, 'Wayan Cleaner', ${A.orgId}) returning id`;
await sql`insert into user_roles (user_id, role_id) select ${cleaner.id}, id from roles where key = 'housekeeper'`;

const { loadDesk } = await import("../../src/features/front-office/desk");
const access = { bookings: true, checkin: true, cleaning: true, assign: true, complete: true, money: true, channels: true, inbox: ["thread" as const, "concierge" as const, "direct" as const] };

loginAs(A);
let d = await loadDesk(A.orgId, access, now);
const failed = (x: typeof d) =>
  Object.entries(x).filter(([, v]) => v && typeof v === "object" && "failed" in v && v.failed).map(([k]) => k);
check("nothing failed", failed(d).length === 0 && !d.staffFailed && !d.arrivals.cleaningFailed, failed(d).join());
check("the day is the Bali day at 00:30", d.today === D && now.toISOString().slice(0, 10) === day(-1));
check("arrivals: the villa that is not clean comes first", d.arrivals.rows.map((r) => r.bookingId).join() === [a.arrLate, a.arrReady].join() && d.arrivals.rows[0].notReady && !d.arrivals.rows[1].notReady, d.arrivals.rows.map((r) => `${r.villaCode}:${r.cleaning?.state}`).join());
check("arrivals: its open cleaning task is on the row", d.arrivals.rows[0].cleaning?.taskId === a.tLate && d.arrivals.rows[1].cleaning?.state === "clean");
check("departures: the overdue one first, then today's", d.departures.rows.map((r) => r.bookingId).join() === [a.over, a.dep].join() && d.departures.rows[0].overdue);
check("cleaning: the rest, check-out without a task included, arrival villa not repeated",
  d.cleaning.rows.map((r) => `${r.villaCode}:${r.state}`).join() === "OUTA:not_planned,OVERA:pending" && d.cleaning.underArrivals === 1,
  d.cleaning.rows.map((r) => `${r.villaCode}:${r.state}`).join());
check("guest waiting, with a link key to that conversation", d.guests.rows.length === 1 && d.guests.rows[0].key === `thread:${a.thread}`);
check("channel problem listed, the double booking only in its own section", d.channels.rows.length === 1 && d.channels.rows[0].title.startsWith("Airbnb signed out"), d.channels.rows.map((r) => r.title).join());
check("double bookings: platform and calendar link", d.conflicts.platform.map((c) => c.id).join() === a.conflict && d.conflicts.calendar.length === 1 && d.conflicts.calendar[0].bookingId === a.unpaid);
check("unpaid: the direct booking, with villa, guest and amount",
  d.unpaid.rows.length === 1 && d.unpaid.rows[0].entityId === a.unpaid && d.unpaid.rows[0].villa === "PAYA" && d.unpaid.rows[0].guest === "Lee Unpaid A" && d.unpaid.rows[0].moneyMinor === 150000,
  JSON.stringify(d.unpaid.rows[0]));
check("cleaner to assign is our own", d.staff.map((s) => s.id).join() === cleaner.id);
const text = JSON.stringify(d);
check("nothing of the second company", Object.values(b).every((id) => !text.includes(id)) && !/Lee Unpaid B|Where is the key B|LATEB|OUTB/.test(text));
loginAs(B);
const db = await loadDesk(B.orgId, access, now);
check("the second company sees only its own", db.arrivals.rows.length === 2 && Object.values(a).every((id) => !JSON.stringify(db).includes(id)));
loginAs(A);

// Early morning: 7 days ahead is counted from the Bali day.
await sql`update bookings set check_in = ${day(7)}, check_out = ${day(9)} where id = ${a.unpaid}`;
d = await loadDesk(A.orgId, access, now);
check("00:30 Bali: a check-in seven days ahead is already listed as unpaid", d.unpaid.rows.length === 1);

// Turnover SLA: a cleaning finished as a task is not reported as not started.
const { collectTurnoverSlaFlags } = await import("../../src/features/operations/turnover-sla-queries");
const noon = new Date(`${D}T13:00:00+08:00`);
const flagged = async () => (await collectTurnoverSlaFlags(A.orgId, noon)).map((f) => f.villaId);
const [dep2] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, status)
  values ((select project_id from villas where id = ${a.OUT}), (select id from asset_types limit 1), 'SLAA', ${"sla" + tag}, 'SLAA', 'ready') returning id`;
for (const [from, to] of [[-2, 0], [0, 2]]) {
  await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, gross_amount, currency)
    values (${A.orgId}, ${dep2.id}, ${"S" + from + tag}, 'confirmed', ${day(from)}, ${day(to)}, 2, 10, 'USD')`;
}
check("turnover with nothing done is flagged", (await flagged()).includes(dep2.id));
await sql`insert into operation_tasks (organization_id, task_code, villa_id, title, category, status, scheduled_for)
  values (${A.orgId}, ${"SLA" + tag}, ${dep2.id}, 'Cleaning', 'housekeeping', 'completed', ${D})`;
check("completed cleaning task clears the turnover flag", !(await flagged()).includes(dep2.id));
await sql`delete from bookings where villa_id = ${dep2.id}`;

// ---- in-place actions ----
const ops = await import("../../src/features/operations/actions");
const bk = await import("../../src/features/bookings/actions");
const foreign = await act(() => ops.assignOperationTaskAction(null, fd({ id: a.tLate, assignedTo: B.userId })));
check("a cleaner of another company cannot be assigned", foreign.result?.ok === false && (await sql`select assigned_to from operation_tasks where id = ${a.tLate}`)[0].assigned_to === null, JSON.stringify(foreign));
const assigned = await act(() => ops.assignOperationTaskAction(null, fd({ id: a.tLate, assignedTo: cleaner.id })));
d = await loadDesk(A.orgId, access, now);
check("assign: the row names the cleaner", assigned.result?.ok === true && d.arrivals.rows[0].cleaning?.assigneeName === "Wayan Cleaner");
for (const status of ["in_progress", "completed"]) await act(() => ops.updateOperationTaskStatusAction(null, fd({ id: a.tLate, status })));
d = await loadDesk(A.orgId, access, now);
check("cleaned: the arrival is ready and nothing is left under arrivals", d.arrivals.rows.every((r) => !r.notReady) && d.cleaning.underArrivals === 0);
await act(() => bk.setBookingStatusAction(null, fd({ id: a.arrLate, status: "checked_in" })));
await act(() => bk.setBookingStatusAction(null, fd({ id: a.over, status: "checked_out" })));
d = await loadDesk(A.orgId, access, now);
check("check in and check out show on the desk", d.arrivals.rows.find((r) => r.bookingId === a.arrLate)?.inHouse === true && !d.departures.rows.some((r) => r.bookingId === a.over));

// ---- a reader that fails is never "nothing to do" ----
await sql`alter table channel_alerts rename to channel_alerts_off`;
await sql`alter table conversation_threads rename to conversation_threads_off`;
try {
  d = await loadDesk(A.orgId, access, now);
} finally {
  await sql`alter table channel_alerts_off rename to channel_alerts`;
  await sql`alter table conversation_threads_off rename to conversation_threads`;
}
check("failed readers mark their sections, the rest still load", d.channels.failed && d.guests.failed && !d.unpaid.failed && d.arrivals.rows.length === 2, failed(d).join());

// ---- roles ----
d = await loadDesk(A.orgId, { ...access, bookings: false, channels: false, assign: false }, now);
check("without the permission nothing is read", d.arrivals.rows.length === 0 && d.conflicts.platform.length === 0 && d.staff.length === 0 && !d.arrivals.failed && !d.conflicts.failed);

// ---- the company switch ----
const { getWorkTools } = await import("../../src/features/workspace/tools");
const { setWorkToolAction } = await import("../../src/features/workspace/tool-actions");
check("the desk is off until switched on", (await getWorkTools(A.orgId)).managerDesk === false);
await act(() => setWorkToolAction({ tool: "managerDesk", on: true }));
check("switched on for this company only", (await getWorkTools(A.orgId)).managerDesk && !(await getWorkTools(B.orgId)).managerDesk);

await done();
