// Investor portal access grant and the quarterly update: draft, approve, send.
import { done, fill, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text, dump } from "./lib.mjs";
const tag = Date.now().toString(36);
const [inv] = await rows(sql`insert into investors (organization_id, investor_code, investor_type, legal_name, kyc_status) values (${ORG}, ${"GA-" + tag}, 'lp_private', ${"Grant LP " + tag}, 'approved') returning id`);
const url = `/development-os/investors/GA-${tag}/grant-access`;
const page = await open(url);
const flat = async () => (await text(page)).replace(/\s+/g, " ");
const f = "form:has([name=email])";
const links = () => rows(sql`select u.email from app_users_investors a join app_users u on u.id = a.app_user_id where a.investor_id = ${inv.id}`);

await fill(page, { email: `ga-${tag}@example.test`, authMethod: "password" }, f);
markLog(); await press(page, "Grant access", { root: f });
report("grant access (password method, no password)", (await links()).length === 0, `${await notice(page)} ${(await flat()).match(/.{0,80}password required.{0,80}|.{0,40}initialPassword.{0,80}|Password must.{0,80}/i)?.[0]} invalid=${await page.locator(f + " input:invalid").count()} ${newLog()}`);

await goto(page, url);
await fill(page, { email: `ga-${tag}@example.test`, authMethod: "magic_link" }, f);
markLog(); await press(page, "Grant access", { root: f, dbl: true });
await page.waitForTimeout(2000);
let l = await links();
report("grant access (double click)", l.length === 1, `${l.length} :: ${(await flat()).match(/GRANT EMAIL.{0,500}/i)?.[0] ?? (await flat()).slice(150, 700)} ${newLog()}`);
await goto(page, url);
report("grant access persists after reload", (await flat()).includes(`ga-${tag}@example.test`), (await flat()).slice(150, 500));

await goto(page, "/development-os/investor-updates");
const sel = page.locator("main select").first();
const [pid] = await rows(sql`select id, name from projects where organization_id = ${ORG} and id not in (select project_id from investor_updates) and id in (select project_id from capital_commitments where project_id is not null) order by created_at limit 1`);
const n0 = (await rows(sql`select count(*)::int n from investor_updates where organization_id = ${ORG}`))[0].n;
console.log("projects in picker:", await sel.locator("option").count());
await sel.selectOption(pid.id);
markLog(); await press(page, "Build draft from project data", { dbl: true });
await page.waitForTimeout(2000);
const n1 = (await rows(sql`select count(*)::int n from investor_updates where organization_id = ${ORG}`))[0].n;
report("investor update draft (double click)", n1 - n0 === 1, `${n1 - n0} ${page.url().slice(-60)} ${await notice(page)} ${newLog()}`);
const uid = page.url().split("/").pop();
const up = async () => (await rows(sql`select * from investor_updates where id = ${uid}`))[0];
await press(page, "Approve", { dbl: true });
report("investor update approve", (await up()).status === "approved", `${(await up()).status} ${await notice(page)}`);
console.log(await dump(page, "main form"));
const send = page.getByRole("button", { name: /send/i }).first();
if (await send.count()) {
  markLog(); await send.dblclick(); await page.waitForTimeout(3000);
  const d = await rows(sql`select * from investor_update_deliveries where update_id = ${uid}`).catch((e) => e.message);
  report("investor update send (double click, email unconfigured)", true, `${(await up()).status} deliveries=${d.length ?? d} ${await notice(page)} ${(await flat()).slice(0, 500)} ${newLog()}`);
}
if (page.errors.length) console.log([...new Set(page.errors)].slice(0, 6));
await done();
