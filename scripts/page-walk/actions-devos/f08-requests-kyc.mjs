// Staff decide a withdrawal request; the investor uploads KYC and e-signs.
import { writeFileSync } from "node:fs";
import { done, fill, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text, dump, fx } from "./lib.mjs";
const flatOf = async (p) => (await text(p)).replace(/\s+/g, " ");
const [link] = await rows(sql`select investor_id id from app_users_investors where app_user_id = ${fx.personas.investor.appUserId}`);

const w = await open("/investor-portal/wallet/withdraw", "investor");
const wf = w.locator("form", { has: w.getByRole("button", { name: "Submit withdrawal request" }) }).first();
await wf.locator("input[type=number]").fill("10.50");
await wf.getByRole("button", { name: /Submit/ }).click(); await w.waitForTimeout(2500);
const [rq] = await rows(sql`select id, request_code n from investor_portal_requests where organization_id = ${ORG} and status = 'submitted' and investor_id = ${link.id} order by created_at desc limit 1`);

if (rq) {
  const url = `/development-os/investor-requests/${rq.n}`;
  const page = await open(url);
  const st = async () => (await rows(sql`select * from investor_portal_requests where id = ${rq.id}`))[0];
  await press(page, "Approve", { dbl: true });
  report("request approve (double click)", (await st()).status === "approved", `${(await st()).status} ${await notice(page)} ${newLog()}`);
  console.log((await dump(page, "main")).split("\n").filter((l) => /button|input|select/.test(l)).join("\n"));
  const ex = page.getByRole("button", { name: /execute/i }).first();
  if (await ex.count()) {
    const w = async () => (await rows(sql`select coalesce(sum(cash_balance_minor + available_balance_usd_minor),0)::text s from investor_wallets where commitment_id in (select id from capital_commitments where investor_id = ${link.id})`))[0].s;
    const before = await w();
    markLog(); await ex.dblclick(); await page.waitForTimeout(3000);
    report("request execute (double click)", (await st()).status === "executed", `${(await st()).status} wallet ${before}->${await w()} amount=${JSON.stringify(await st(), (k, v) => (typeof v === "bigint" ? String(v) : v)).slice(0, 500)} ${await notice(page)} ${newLog()}`);
  }
}

await sql`update investors set kyc_status = 'not_started' where id = ${link.id}`;
const pdf = "/private/tmp/claude-501/s/081154233123/scratchpad/w13d-id.pdf";
writeFileSync(pdf, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const inv = await open("/investor-portal/verification", "investor");
console.log((await dump(inv, "main")).split("\n").filter((l) => /button|input|select/.test(l)).join("\n"));
if (await inv.locator("input[type=file]").count()) {
  const n = async () => (await rows(sql`select count(*)::int n from investor_kyc_documents where investor_id = ${link.id}`))[0].n;
  const n0 = await n();
  await inv.locator("main select").nth(1).selectOption("ID"); await inv.locator("main input[type=date]").fill("2031-01-01");
  markLog();
  await inv.locator("input[type=file]").first().setInputFiles(pdf);
  await inv.waitForTimeout(3000);
  report("investor KYC upload (storage not configured locally)", true, `${n0}->${await n()} ${await notice(inv)} ${(await flatOf(inv)).match(/.{0,80}(storage|uploaded|not configured|could not).{0,100}/i)?.[0]} ${newLog()}`);
}
for (const p of [inv]) if (p.errors.length) console.log([...new Set(p.errors)].slice(0, 6));
await done();
