// Expense void, owner statement issue/approve, payout line and batch.
import { ORG, done, fill, go, logMark, logSince, main, messages, open, settle, sql } from "./lib.mjs";

const show = async (label, page, from) => console.log(`-- ${label}\n   msg=${JSON.stringify((await messages(page)).filter((m) => !m.startsWith("Connected")))} dialogs=${JSON.stringify(page.dialogs.splice(0))}\n   errors=${JSON.stringify(page.errors.splice(0))} log=${logSince(from).slice(0, 400)}`);
const buttons = async (scope) => (await scope.locator("button:visible").allInnerTexts()).map((t) => t.replace(/\n/g, " ")).filter(Boolean).join(" | ").slice(0, 400);
const page = await open("admin", "/dashboard/finance/expenses");

let from = logMark();
const voided = async () => (await sql`select count(*) filter (where voided_at is not null)::int voided, count(*)::int n from expense_lines`.catch(async () => sql`select count(*) filter (where status='voided')::int voided, count(*)::int n from expense_lines`))[0];
console.log("expenses", await voided());
await page.getByRole("button", { name: "Void" }).first().click();
await settle(page);
console.log("   after click:", await buttons(page.locator("body")));
const d = page.getByRole("dialog");
if (await d.count()) {
  console.log("   dialog:", (await d.innerText()).replace(/\n/g, " | "));
  await d.locator("button").last().dblclick();
  await settle(page);
}
await show("void expense", page, from);
console.log("  ", await voided());

// statement
const [st] = await sql`select id, status, owner_state from owner_statements where organization_id=${ORG} order by (status='draft') desc, created_at desc limit 1`;
const row = async () => (await sql`select status, owner_state, issued_at is not null issued, approved_at is not null approved from owner_statements where id=${st.id}`)[0];
await go(page, `/dashboard/finance/statements/${st.id}`);
console.log("statement", await row(), await buttons(page.locator("main")));
for (const name of ["Issue", "Approve", "Mark paid"]) {
  const b = page.locator("main").getByRole("button", { name }).first();
  if (!(await b.count())) { console.log(`-- ${name}: not offered`); continue; }
  from = logMark();
  await b.dblclick();
  await settle(page);
  if (await d.count()) {
    console.log("   dialog:", (await d.innerText()).replace(/\n/g, " | ").slice(0, 500));
    await d.locator("button").last().click().catch(() => {});
    await settle(page);
  }
  await show(name, page, from);
  await page.reload(); await settle(page);
  console.log("  ", await row(), await buttons(page.locator("main")));
}
await go(page, `/dashboard/finance?id=${st.id}`);
console.log("cabinet buttons:", await buttons(page.locator("main")));
const mail = page.locator('main input[type="email"]').first();
if (await mail.count()) {
  from = logMark();
  await mail.fill("owner@example.test");
  await page.getByRole("button", { name: "Email to owner" }).first().click();
  await settle(page);
  console.log("   note:", await page.locator('main [role="status"]').allInnerTexts());
  await show("send", page, from);
  console.log("  ", (await sql`select status, sent_to_email, sent_at from owner_statements where id=${st.id}`)[0]);
}

// payouts
await go(page, "/dashboard/finance/payouts");
const pay = async () => ({ lines: await sql`select status, amount_minor::text, currency, organization_id=${ORG} own, payout_batch_id is not null batched from payout_lines order by created_at desc limit 2`, batches: await sql`select status, batch_code from payout_batches where organization_id=${ORG} order by created_at desc limit 1` });
for (const opener of [/New line/]) {
  from = logMark();
  await page.locator(".page-header button").filter({ hasText: opener }).first().click().catch(() => {});
  await settle(page);
  if (!(await d.count())) { console.log("no line dialog", await buttons(page.locator(".page-header"))); continue; }
  const save = d.locator("button[type=submit]").last();
  await save.click(); await settle(page);
  console.log("-- empty line:", await messages(page), (await d.innerText()).replace(/\n/g, " | ").slice(-200));
  await fill(d, { ownerId: 1 });
  await d.locator('input[inputmode="decimal"]').first().fill("1234.56").catch((e) => console.log(e.message.split("\n")[0]));
  await save.dblclick(); await settle(page);
  await show("payout line (double click)", page, from);
  console.log("  ", await pay(), (await d.count()) ? (await d.innerText()).replace(/\n/g, " | ").slice(-200) : "dialog closed");
}
for (const name of ["Approve", "Mark paid"]) {
  await go(page, "/dashboard/finance/payouts");
  from = logMark();
  const r = page.locator("tr").filter({ hasText: "1,234" }).first();
  if (!(await r.count())) { console.log(`-- line ${name}: row not found`); break; }
  await r.getByRole("button", { name }).dblclick().catch((e) => console.log(e.message.split("\n")[0]));
  await settle(page);
  await show(`line ${name}`, page, from);
  console.log("  ", (await pay()).lines[0]);
}
await done();
