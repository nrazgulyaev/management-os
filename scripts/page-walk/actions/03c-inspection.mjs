// Start an ad-hoc inspection, fail one point, raise a ticket, finish.
import { done, go, logMark, logSince, main, messages, open, settle, sql } from "./lib.mjs";

const n = async () => (await sql`select (select count(*) from inspections)::int inspections, (select count(*) from maintenance_tickets)::int tickets`)[0];
const show = async (label, page, from) => console.log(`-- ${label}\n   db=${JSON.stringify(await n())} msg=${JSON.stringify((await messages(page)).filter((m) => !m.startsWith("Connected")))} errors=${JSON.stringify(page.errors.splice(0))} log=${logSince(from).slice(0, 300)}`);
const page = await open("admin", "/dashboard/operations/inspections");
if (!(await page.locator('select[aria-label="Villa"]').count())) console.log("no villa select");
await page.locator('select[aria-label="Villa"]').selectOption({ index: 1 });
let from = logMark();
console.log("before", await n());
await page.getByRole("button", { name: "Start inspection" }).first().dblclick();
await page.waitForURL(/inspections\/[0-9a-f-]{36}/, { timeout: 8000 }).catch(() => {});
await settle(page);
await show("start (double click) " + page.url().slice(-36), page, from);
if (!/inspections\/[0-9a-f-]{36}/.test(page.url())) console.log((await main(page)).slice(0, 1200));
else {
  const id = page.url().slice(-36);
  const passes = page.getByRole("button", { name: "Pass", exact: true });
  const total = await passes.count();
  await page.getByRole("button", { name: "Fail", exact: true }).first().click();
  for (let i = 1; i < total; i++) await passes.nth(i).click();
  await page.waitForTimeout(3000); await settle(page);
  console.log("items", total, await sql`select result, count(*)::int from inspection_items where inspection_id=${id} group by 1`);
  from = logMark();
  if (await page.getByRole("button", { name: "Create ticket…" }).count()) {
    await page.getByRole("button", { name: "Create ticket…" }).click();
    await page.getByRole("button", { name: "Maintenance ticket" }).dblclick();
  }
  await settle(page);
  await show("raise ticket", page, from);
  from = logMark();
  await page.getByRole("button", { name: "Finish inspection" }).dblclick();
  await page.waitForTimeout(3000); await settle(page);
  await show("finish", page, from);
  console.log("  ", await sql`select status, result, score_pct from inspections where id=${id}`, (await main(page)).match(/Completed[^\n]*|Finish[^\n]*/)?.[0], "enabled:", await page.getByRole("button", { name: "Finish inspection" }).isEnabled().catch(() => "-"));
  await page.reload(); await settle(page);
  console.log("   after reload:", (await main(page)).match(/Completed[^\n]*/)?.[0]);
}
await done();
