import { done, fill, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text, dump, settle } from "./lib.mjs";
const short = (d) => d.split("\n").filter((l) => /button|input|select|textarea/.test(l) && !/Sign out|Search villa/.test(l)).map((l) => l.slice(0, 200)).join("\n");
const page = await open("/development-os/invoices");
const flat = async () => (await text(page)).replace(/\s+/g, " ");
const [i] = await rows(sql`select i.id, i.invoice_number n, i.status from invoices i join contract_groups g on g.id = i.contract_group_id where g.organization_id = ${ORG} and i.status = 'draft' order by i.created_at desc limit 1`);
const row = () => page.locator("main tr").filter({ hasText: i.n });
const st = async () => (await rows(sql`select status from invoices where id = ${i.id}`))[0].status;
markLog(); await row().getByRole("button", { name: "Send" }).dblclick(); await page.waitForTimeout(3000);
report("invoice send, email unconfigured (double click)", true, `${await st()} :: ${(await row().innerText()).replace(/\s+/g, " ")} ${newLog()}`);
const link = page.getByRole("link", { name: "Open invoice settings" });
if (await link.count()) {
  await link.first().click(); await page.waitForURL(/settings/); await settle(page);
  console.log(page.url(), short(await dump(page, "main")));
}
if (page.errors.length) console.log([...new Set(page.errors)].slice(0, 6));
await done();
