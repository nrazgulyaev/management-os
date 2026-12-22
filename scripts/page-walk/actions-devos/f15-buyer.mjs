// Buyer confirms a transfer, opens the signing request, submits KYC with nothing.
import { done, fill, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text, dump, settle } from "./lib.mjs";
const G = process.argv[2];
const short = (d) => d.split("\n").filter((l) => /button|input|select|textarea/.test(l) && !/Sign out/.test(l)).map((l) => l.slice(0, 200)).join("\n");
const page = await open("/buyer-portal/payments", "buyer");
const flat = async () => (await text(page)).replace(/\s+/g, " ");
const ms = () => rows(sql`select status, paid_amount_usd_minor::text p, notes from contract_milestones where contract_group_id = ${G} order by sequence`);
markLog(); await page.getByRole("button", { name: "Mark as paid" }).first().click(); await page.waitForTimeout(800);
console.log("after click:", page.lastDialog, short(await dump(page, "main")));
const confirm = page.getByRole("button", { name: "Yes, mark paid" }).first();
if (await confirm.count()) await confirm.dblclick();
await page.waitForTimeout(3000);
let m = await ms();
report("buyer mark instalment paid", m[1].status === "paid" && m[1].p === "17500000", `${JSON.stringify(m.map((x) => [x.status, x.p]))} ${await notice(page)} ${newLog()}`);
await page.reload(); await settle(page);
report("buyer payment persists", /\$250,000\.00 \/ \$250,000\.00/.test(await flat()), (await flat()).match(/.{0,40}paid of total/g)?.join(" | "));

await goto(page, "/buyer-portal/contract");
await page.getByRole("link", { name: /Review & sign/ }).first().click(); await page.waitForURL(/esign/); await settle(page);
console.log("esign:", (await flat()).slice(0, 700), "\n", short(await dump(page, "main")));
const sendCode = page.getByRole("button", { name: /code/i }).first();
if (await sendCode.count()) { markLog(); await sendCode.click(); await page.waitForTimeout(2500); report("buyer e-sign: request code with email unconfigured", /not configured|not be emailed|not emailed/i.test(await flat()), `${(await flat()).match(/.{0,120}(code|email).{0,120}/gi)?.slice(0, 3)} ${await notice(page)} ${newLog()}`); }

await goto(page, "/buyer-portal/kyc");
markLog(); await press(page, "Submit for verification");
report("buyer KYC submit without documents", /upload|required/i.test((await page.locator("main [role=alert], main [class*=danger]").allInnerTexts()).join()), `alerts=${await page.locator("main [role=alert], main [class*=danger]").allInnerTexts()} lastDialog=${page.lastDialog} |${await notice(page)} ${(await flat()).match(/.{0,100}(upload|required|submitted|review).{0,100}/i)?.[0]} ${newLog()}`);
console.log(await rows(sql`select kyc_status from buyers where id = 'c4ec4a4e-497a-4875-af33-f9b199c26f06'`));
if (page.errors.length) console.log([...new Set(page.errors)].slice(0, 6));
await done();
