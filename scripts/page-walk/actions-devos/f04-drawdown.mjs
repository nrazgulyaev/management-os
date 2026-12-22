// Commitment page: request a capital call, confirm the receipt, check wallet.
import { done, dump, fill, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text } from "./lib.mjs";
const J = (v) => JSON.stringify(v, (k, x) => (typeof x === "bigint" ? String(x) : x));
const [c] = await rows(sql`select id, investor_id, project_id from capital_commitments where organization_id = ${ORG} and commitment_code like 'CM-%' and status = 'active' and project_id is not null order by created_at desc limit 1`);
const url = `/development-os/commitments/${c.id}`;
const page = await open(url);
const f = "form:has([name=amountMajor])";
const dq = () => rows(sql`select drawdown_number n, amount_usd_minor::text usd, status, organization_id o, due_date from capital_drawdowns where commitment_id = ${c.id} order by drawdown_number`);
const before = (await dq()).length;

await press(page, "Request capital call");
await fill(page, { amountMajor: "-10", dueDate: "2027-01-31" }, f);
await press(page, "Request call", { root: f });
report("capital call (negative amount)", (await dq()).length === before, await notice(page));
await goto(page, url); await press(page, "Request capital call");
await fill(page, { amountMajor: "9999999", dueDate: "2027-01-31" }, f);
await press(page, "Request call", { root: f });
report("capital call (more than committed)", (await dq()).length === before, await notice(page));
await goto(page, url); await press(page, "Request capital call"); markLog();
await fill(page, { amountMajor: "25000.50", dueDate: "2027-01-31" }, f);
await press(page, "Request call", { root: f, dbl: true });
let r = await dq();
report("capital call (double click)", r.length === before + 1 && r.at(-1).usd === "2500050" && r.at(-1).o === ORG, `rows=${r.length - before} ${J(r.at(-1))} ${await notice(page)} ${newLog()}`);
await goto(page, url);
console.log((await dump(page, "main")).split("\n").filter((l) => l.startsWith("button")).join("; "));
const confirmBtn = page.getByRole("button", { name: /confirm|receipt|received/i }).first();
if (await confirmBtn.count()) {
  await confirmBtn.click(); await page.waitForTimeout(800);
  console.log(await dump(page, "main"));
}
if (page.errors.length) console.log([...new Set(page.errors)].slice(0, 6));
await done();
