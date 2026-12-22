import { done, fill, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text, dump, settle } from "./lib.mjs";
const J = (v) => JSON.stringify(v, (k, x) => (typeof x === "bigint" ? String(x) : x));
const G = process.argv[2];
const short = (d) => d.split("\n").filter((l) => /button|input|select|textarea|^a /.test(l) && !/Sign out|Search villa/.test(l)).map((l) => l.slice(0, 200)).join("\n");
const page = await open(`/development-os/contracts/${G}`);
const flat = async () => (await text(page)).replace(/\s+/g, " ");
const inv = () => rows(sql`select i.* from invoices i join contract_milestones m on m.id = i.milestone_id where m.contract_group_id = ${G}`);
await press(page, "Issue invoice");
console.log(short(await dump(page, "body")).slice(-1800));
const F = "form:has([name=milestoneId])";
if (await page.locator(F).count()) {
  const m = page.locator(F + " select[name=milestoneId] option");
  if (await m.count()) await page.locator(F + " select[name=milestoneId]").selectOption({ index: (await m.count()) - 1 });
  const before = (await inv()).length;
  markLog(); await page.locator(F).getByRole("button", { name: /issue|create|save/i }).last().dblclick(); await page.waitForTimeout(3000);
  const a = await inv();
  report("issue invoice (double click)", a.length === before + 1 && a[0].organization_id === ORG, `${a.length - before} ${J(a[0])?.slice(0, 300)} ${await notice(page)} ${newLog()}`);
}
// E-signature with email unconfigured.
await goto(page, `/development-os/contracts/${G}`);
await fill(page, { }, "main");
const sign = page.locator("main form", { has: page.getByRole("button", { name: "Send for signature" }) });
await sign.locator("input[type=email]").fill("not-an-email");
await sign.getByRole("button", { name: "Send for signature" }).click(); await settle(page, 1200);
const reqs = () => rows(sql`select count(*)::int n from document_signature_requests where organization_id = ${ORG}`).then((r) => r[0].n).catch((e) => e.message);
const s0 = await reqs();
report("e-sign (bad email)", await sign.locator("input:invalid").count() > 0, String(s0));
await sign.locator("input[type=email]").fill("buyer@example.test");
markLog(); await sign.getByRole("button", { name: "Send for signature" }).dblclick(); await page.waitForTimeout(3000);
report("e-sign send (double click, email unconfigured)", (await reqs()) - s0 <= 1, `${s0}->${await reqs()} ${await notice(page)} ${(await flat()).match(/.{0,80}(email|link|configured|could not).{0,120}/gi)?.slice(0, 4)} ${newLog()}`);
await goto(page, "/development-os/invoices");
console.log((await flat()).slice(0, 700));
console.log(short(await dump(page, "main")).slice(0, 900));
const gen = page.getByRole("button", { name: "Generate PDF" }).first();
if (await gen.count()) { markLog(); await gen.click(); await page.waitForTimeout(4000); report("invoice generate PDF", !/went wrong/i.test(await flat()), `${await notice(page)} ${(await flat()).match(/.{0,60}(storage|configured|could not|generated).{0,80}/i)?.[0]} ${newLog()}`); }
const dl = await page.locator('a[href*="/pdf"]').first().getAttribute("href").catch(() => null);
if (dl) { const r = await page.request.get("http://localhost:3241" + dl); report("invoice PDF download", r.status() === 200 && (await r.body()).subarray(0, 4).toString() === "%PDF", `${r.status()} ${r.headers()["content-type"]} ${(await r.body()).length}`); }
if (page.errors.length) console.log([...new Set(page.errors)].slice(0, 6));
await done();
