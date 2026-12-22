// Payout line: approve, mark paid. Payout batch: approve. Statement: mark paid.
import { ORG, done, go, messages, open, settle, sql } from "./lib.mjs";

const page = await open("admin", "/dashboard/finance/payouts");
const line = async () => (await sql`select status, paid_at is not null paid from payout_lines where organization_id=${ORG} and amount_minor=123456 order by created_at desc limit 1`)[0];
for (const name of ["Approve", "Mark paid"]) {
  await go(page, "/dashboard/finance/payouts");
  await page.locator("tr").filter({ hasText: "1,234" }).first().getByRole("button", { name }).click({ timeout: 5000 }).catch((e) => console.log(e.message.split("\n")[0]));
  await settle(page);
  console.log(`line ${name}:`, await line(), (await messages(page)).filter((m) => !m.startsWith("Connected")));
}
const batch = async () => (await sql`select status from payout_batches where organization_id=${ORG} order by created_at desc limit 1`)[0];
await go(page, "/dashboard/finance/payouts");
console.log("batch before", await batch());
await page.getByRole("button", { name: "Approve" }).first().click({ timeout: 5000 }).catch((e) => console.log(e.message.split("\n")[0]));
await settle(page);
console.log("batch after Approve", await batch(), (await messages(page)).filter((m) => !m.startsWith("Connected")));
const [st] = await sql`select id from owner_statements where organization_id=${ORG} and status='approved' limit 1`;
if (st) {
  await go(page, `/dashboard/finance/statements/${st.id}`);
  await page.getByRole("button", { name: "Mark paid" }).click();
  await settle(page);
  console.log("statement mark paid:", await page.locator('main [role="alert"]').allInnerTexts(), page.errors);
}
await done();
