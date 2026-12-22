// Task lifecycle (field app), maintenance ticket, damage claim, inspection.
import { ORG, done, fill, fx, go, logMark, logSince, main, messages, open, rolePersona, settle, sql } from "./lib.mjs";

const show = async (label, page, from) => {
  console.log(`-- ${label}\n   msg=${JSON.stringify((await messages(page)).filter((m) => !m.startsWith("Connected")))}\n   errors=${JSON.stringify(page.errors.splice(0))} log=${logSince(from).slice(0, 400)}`);
};
const buttons = async (page) => (await page.locator("main button:visible, body > div button:visible").allInnerTexts()).map((t) => t.replace(/\n/g, " ")).filter(Boolean).join(" | ").slice(0, 300);
async function press(page, name, label, { double = true } = {}) {
  const from = logMark();
  const b = page.getByRole("button", { name, exact: true }).first();
  if (!(await b.count())) return console.log(`-- ${label}: no button "${name}" (${await buttons(page)})`);
  if (await b.isDisabled()) return console.log(`-- ${label}: DISABLED title=${await b.getAttribute("title")}`);
  await (double ? b.dblclick() : b.click());
  await settle(page);
  await show(label, page, from);
}

const who = await rolePersona("housekeeper");
const [hk] = await sql`select id from app_users where email=${fx.personas[who].email}`;
const [t] = await sql`select id from operation_tasks where organization_id=${ORG} and title like 'PW%' and status='scheduled' order by created_at desc limit 1`;
await sql`update operation_tasks set assigned_to=${hk.id} where id=${t.id}`;
const task = async () => (await sql`select status, started_at is not null started, completed_at is not null completed from operation_tasks where id=${t.id}`)[0];
const events = async () => (await sql`select count(*)::int n from operation_task_events where task_id=${t.id}`.catch(() => [{ n: "-" }]))[0].n;

const f = await open(who, `/field/tasks/${t.id}`);
await press(f, "Start", "field start");
console.log("   db:", await task(), "events", await events(), "buttons:", await buttons(f));
await press(f, "Log material used", "field log material (open)", { double: false });
const dlg = f.getByRole("dialog");
if (await dlg.count()) {
  console.log("   dialog:", (await dlg.innerText()).replace(/\n/g, " | ").slice(0, 300));
  await dlg.locator("button[type=submit]").last().click().catch((e) => console.log("   ", e.message.split("\n")[0]));
  await settle(f);
  console.log("   empty submit:", (await dlg.innerText().catch(() => "closed")).replace(/\n/g, " | ").slice(-200), await messages(f));
}
await go(f, `/field/tasks/${t.id}`);
await press(f, "Submit for review", "field submit for review");
console.log("   db:", await task(), "buttons:", await buttons(f));
await f.reload(); await settle(f);
console.log("   after reload:", (await main(f)).split("\n").slice(2, 8).join(" / "));

const a = await open("admin", `/dashboard/operations/tasks/${t.id}`);
console.log("admin task buttons:", await buttons(a));

// maintenance ticket
const [m] = await sql`select id from maintenance_tickets where title like 'PW%' order by created_at desc limit 1`;
const ticket = async () => (await sql`select status, task_id is not null has_task, triage_level from maintenance_tickets where id=${m.id}`)[0];
await go(a, `/dashboard/operations/maintenance/${m.id}`);
console.log("ticket:", await ticket(), await buttons(a));
await press(a, "Assign", "assign empty", { double: false });
await a.locator('[name="assigneeId"]').selectOption({ index: 1 });
await press(a, "Assign", "assign");
console.log("   db:", await ticket());
for (const b of ["Triage", "Confirm triage", "Schedule", "Start"]) {
  await go(a, `/dashboard/operations/maintenance/${m.id}`);
  await press(a, b, `ticket ${b}`, { double: false });
  console.log("   db:", await ticket(), "buttons:", await buttons(a));
}

// damage claim
await go(a, "/dashboard/operations/damage-reports");
const dmg = async () => await sql`select title, status from damage_reports where title like 'PW%' order by created_at desc limit 4`;
console.log("damage:", await dmg(), await buttons(a));
for (const b of ["Start review", "Mark repaired", "Waive"]) {
  await press(a, b, `damage ${b}`);
  console.log("   db:", await dmg(), "buttons:", await buttons(a));
}

await go(a, "/dashboard/operations/inspections");
console.log("inspections:", await buttons(a));
console.log((await main(a)).slice((await main(a)).indexOf("Inspection"), 2500).replace(/\n/g, " / ").slice(0, 900));
await done();
