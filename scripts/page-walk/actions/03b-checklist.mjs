// A housekeeper starts a task, ticks its checklist and submits it.
import { ORG, done, fx, main, messages, open, rolePersona, settle, sql } from "./lib.mjs";

const who = await rolePersona("housekeeper");
const [hk] = await sql`select id from app_users where email=${fx.personas[who].email}`;
const [src] = await sql`select villa_id from operation_tasks where organization_id=${ORG} and villa_id is not null limit 1`;
const [t] = await sql`insert into operation_tasks (organization_id, task_code, title, category, status, villa_id, assigned_to)
  select ${ORG}, ${"PW-CL-" + Date.now()}, 'PW checklist task', 'housekeeping', 'scheduled', ${src.villa_id}, ${hk.id} returning id`;
const [c] = await sql`insert into task_checklists (task_id, status) values (${t.id}, 'open') returning id`;
for (const [n, label] of ["Change linen", "Restock water"].entries())
  await sql`insert into task_checklist_items (checklist_id, section, label, item_type, is_required, sort_order) values (${c.id}, 'Room', ${label}, 'checkbox', true, ${n})`;
const state = async () => ({
  task: (await sql`select status from operation_tasks where id=${t.id}`)[0].status,
  checklist: (await sql`select status from task_checklists where id=${c.id}`)[0].status,
  items: (await sql`select status from task_checklist_items where checklist_id=${c.id} order by sort_order`).map((r) => r.status),
});
const page = await open(who, `/field/tasks/${t.id}`);
const view = async (label) => {
  await settle(page);
  await page.waitForTimeout(1500);
  const buttons = (await page.locator("main button:visible").evaluateAll((els) => els.map((e) => (e.innerText || e.getAttribute("aria-label") || "?").replace(/\n/g, " ") + (e.disabled ? "(off)" : "")))).join(" | ");
  const text = await main(page);
  console.log(`-- ${label}\n   db=${JSON.stringify(await state())}\n   progress=${text.match(/\d\/\d/)?.[0]} buttons: ${buttons}\n   msg=${JSON.stringify(await messages(page))} errors=${JSON.stringify(page.errors.splice(0))}`);
};
const tick = async (label) => {
  const row = page.locator("main div").filter({ hasText: label }).filter({ has: page.locator("button") }).last();
  await row.locator("button").first().click().catch((e) => console.log("   tick:", e.message.split("\n")[0]));
};
await view("open");
await page.getByRole("button", { name: "Start", exact: true }).click();
await view("started");
await tick("Change linen");
await view("ticked first");
await tick("Restock water");
await view("ticked second");
await page.getByRole("button", { name: "Submit for review" }).last().click({ timeout: 4000 }).catch(() => console.log("   submit still disabled"));
await view("submitted");
await page.reload();
await view("reloaded");
await done();
