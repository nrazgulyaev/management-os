// The cleaner's steps, notes that become tasks, photo checks with a stand-in AI, linen, and two companies apart.
// Run like cleaning-plan.mts, after migration 0264.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("CrA", "management");
const B = await makeOrg("CrB", "management");
const report = await import("../../src/features/operations/cleaning-report");
const actions = await import("../../src/features/operations/cleaning-actions");
const linen = await import("../../src/features/operations/linen");
const linenDo = await import("../../src/features/operations/linen-actions");
const { baliDate } = await import("../../src/features/availability/villa-availability");

async function staff(org: string, name: string, role: string) {
  const authId = randomUUID();
  const email = `${name}-${tag}@example.test`.toLowerCase();
  await sql`insert into auth.users (id) values (${authId})`;
  const [u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${authId}, ${email}, ${name}, ${org}) returning id`;
  await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = ${role}`;
  return { orgId: org, userId: u.id as string, authId, email };
}
const wayan = await staff(A.orgId, "Wayan", "housekeeper");
const made = await staff(A.orgId, "Made", "housekeeper");
const senior = await staff(A.orgId, "Ketut", "housekeeping_supervisor");
const foreign = await staff(B.orgId, "Foreign", "housekeeping_supervisor");
const task = async (org: string, to: string) =>
  (await sql`insert into operation_tasks (organization_id, task_code, title, category, status, assigned_to, scheduled_for, due_at, estimated_minutes)
    values (${org}, ${"T" + randomUUID().slice(0, 10)}, 'Villa cleaning', 'housekeeping', 'scheduled', ${to}, ${baliDate()}::date, now() + interval '20 minutes', 15) returning id`)[0].id as string;
const t = await task(A.orgId, wayan.userId);
const of = async () => (await report.loadCleaningReports(A.orgId, [t], { links: false }))[t];
const told = async (key: string) => Number((await sql`select count(*) n from notification_queue where organization_id = ${A.orgId} and dedupe_key like ${key + "%"}`)[0].n);

// Steps.
check("nobody answered and the start is near", (await of()).steps.silent && (await of()).steps.now === "given");
loginAs(made);
check("only the cleaner who has the task can take it", (await act(() => actions.cleanerStepAction({ taskId: t, step: "accepted" }))).result?.ok === false);
loginAs(foreign);
check("another company cannot", (await act(() => actions.cleanerStepAction({ taskId: t, step: "accepted" }))).result?.ok === false);
loginAs(wayan);
await act(() => actions.cleanerStepAction({ taskId: t, step: "accepted" }));
const first = (await of()).acceptedAt!.getTime();
await act(() => actions.cleanerStepAction({ taskId: t, step: "on_way" }));
await act(() => actions.cleanerStepAction({ taskId: t, step: "accepted" }));
let r = await of();
check("taken, then on the way; pressing again changes nothing", r.steps.now === "on_way" && r.acceptedAt!.getTime() === first, JSON.stringify(r.steps));
await sql`update operation_tasks set assigned_to = ${made.userId} where id = ${t}`;
check("given to somebody else, it starts again", (await of()).steps.now === "given");
await sql`update operation_tasks set assigned_to = ${wayan.userId} where id = ${t}`;

// Notes.
const note = async (text: string) => (await sql`insert into cleaning_notes (organization_id, task_id, author_id, kind, body) values (${A.orgId}, ${t}, ${wayan.userId}, 'note', ${text}) returning id`)[0].id as string;
const tasksOf = async (id: string) => sql`select o.title, o.category, o.priority, o.description from operation_tasks o join cleaning_notes n on o.id = any(n.made_task_ids) where n.id = ${id} order by o.title`;
let asked = 0;
const answer = (a: object) => async () => (asked++, JSON.stringify(a));
const n1 = await note("Keran kamar mandi bocor, sabun habis");
const good = answer({ english: "The bathroom tap leaks, the soap is finished", problems: [{ kind: "repair", title: "Fix the bathroom tap", urgent: true }, { kind: "supplies", title: "Bring soap", urgent: false }] });
await Promise.all([report.readNote(A.orgId, n1, good, true), report.readNote(A.orgId, n1, good, true)]);
await report.readNote(A.orgId, n1, good, true);
const two = await tasksOf(n1);
check("a note makes its tasks once", two.length === 2 && two[1].category === "maintenance" && two[1].priority === "urgent" && two[0].category === "procurement", JSON.stringify(two));
check("the managers are told once", (await told(`cleaning-problem:${t}:note:${n1}`)) === 3, String(await told(`cleaning-problem:${t}:note:${n1}`)));
await report.readNote(B.orgId, await note("x"), good, true);
check("another company never reads a note", (await sql`select count(*) n from cleaning_notes where body = 'x' and task_id = ${t} and attempts = 0`)[0].n === "1");
const n2 = await note("Semua sudah bersih");
await report.readNote(A.orgId, n2, answer({ english: "Everything is clean", problems: [] }), true);
check("a good word makes no task and no noise", (await tasksOf(n2)).length === 0 && (await told(`cleaning-problem:${t}:note:${n2}`)) === 0);
const n3 = await note("Lampu mati");
const silent = async () => null;
await report.readNote(A.orgId, n3, silent, true);
const quiet = await told(`cleaning-problem:${t}:note:${n3}`);
await report.readNote(A.orgId, n3, silent, true);
await report.readNote(A.orgId, n3, silent, true);
check("without an answer it is tried again, then the managers get the words", quiet === 0 && (await told(`cleaning-problem:${t}:note:${n3}`)) === 3);
asked = 0;
await report.readNote(A.orgId, await note("Kode pintu 4821"), good, true);
check("a door code is not given to the AI", asked === 0);
await act(() => actions.sendCleaningNoteAction({ taskId: t, text: "Halo", byVoice: true }));
loginAs(made);
check("a cleaner cannot write on somebody else's task", (await act(() => actions.sendCleaningNoteAction({ taskId: t, text: "Halo" }))).result?.ok === false);
loginAs(wayan);
await act(() => actions.reportCleaningProblemAction({ taskId: t, reason: "No clean linen or supplies" }));
r = await of();
const problem = r.notes.find((n) => n.kind === "problem");
check("a tapped problem makes a task without the AI", problem?.tasks[0]?.title === "Bring supplies", JSON.stringify(problem));

// Photos.
const photo = async (mime = "image/jpeg") => (await sql`insert into task_attachments (task_id, storage_path, file_name, mime_type, upload_status) values (${t}, ${`tasks/${randomUUID()}.jpg`}, 'p.jpg', ${mime}, 'uploaded') returning id`)[0].id as string;
const file = async () => new Uint8Array([1, 2, 3]);
const p1 = await photo();
asked = 0;
const torn = answer({ verdict: "look", damage: true, english: "The sofa is torn", indonesian: "Sofa robek" });
await report.checkPhoto(B.orgId, p1, torn, file, true);
check("another company cannot have a photo read", asked === 0);
await report.checkPhoto(A.orgId, p1, torn, file, true);
await report.checkPhoto(A.orgId, p1, torn, file, true);
const seen = (await of()).photos.find((p) => p.id === p1);
check("a photo is read once and damage reaches the managers", asked === 1 && seen?.verdict === "look" && seen.findingId === "Sofa robek" && (await told(`cleaning-problem:${t}:photo:${p1}`)) === 3, `${asked} ${JSON.stringify(seen)}`);
const p2 = await photo();
for (let i = 0; i < 5; i++) await report.checkPhoto(A.orgId, p2, silent, file, true);
const [k] = await sql`select attempts, verdict from cleaning_photo_checks where attachment_id = ${p2}`;
check("a photo without an answer is tried three times", k.attempts === 3 && k.verdict === null, JSON.stringify(k));
check("the task stays as it is whatever the AI says", (await sql`select status from operation_tasks where id = ${t}`)[0].status === "blocked");

// Linen.
await Promise.all([1, 2].map(() => act(() => linenDo.addDirtyLinenAction({ sheet: 5, bath_towel: 4 }))));
await act(() => linenDo.addDirtyLinenAction({ sheet: -2 }));
let desk = await linen.loadLinen(A.orgId);
check("the pile adds up", desk.dirty.sheet === 8 && desk.dirty.bath_towel === 8, JSON.stringify(desk.dirty));
const plain = await act(() => linenDo.sendLinenAction({ laundry: "Bersih" }));
check("a cleaner cannot send it", (plain.result as { ok: boolean } | undefined)?.ok !== true);
loginAs(senior);
await act(() => linenDo.sendLinenAction({ laundry: "Bersih" }));
desk = await linen.loadLinen(A.orgId);
check("the senior cleaner sends the whole pile", desk.away.length === 1 && desk.dirty.sheet === undefined && desk.away[0].laundry === "Bersih", JSON.stringify(desk));
await sql`update linen_loads set sent_at = now() - interval '4 days' where id = ${desk.away[0].id}`;
await linen.lateLaundry(A.orgId);
await sql`update notification_queue set status = 'sent' where organization_id = ${A.orgId} and dedupe_key like 'linen:late:%'`;
await linen.lateLaundry(A.orgId);
check("late linen is told once", (await told("linen:late:")) === 3, String(await told("linen:late:")));
loginAs(foreign);
check("another company cannot take a load back", (await act(() => linenDo.linenBackAction({ loadId: desk.away[0].id, back: {} }))).result?.ok === false);
check("and sees none of it", (await linen.loadLinen(B.orgId)).away.length === 0);
loginAs(senior);
await act(() => linenDo.linenBackAction({ loadId: desk.away[0].id, back: { sheet: 7, bath_towel: 8 } }));
const again = await act(() => linenDo.linenBackAction({ loadId: desk.away[0].id, back: {} }));
const [lost] = await sql`select title from notification_queue where organization_id = ${A.orgId} and dedupe_key like 'linen:missing:%'`;
check("what did not come back is told, once", again.result?.ok === false && lost?.title === "1 piece missing from Bersih", JSON.stringify(lost));
await done();
