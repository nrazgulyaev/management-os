// Team employee invite, branding save, inbox reply, billing upgrade page.
import { ORG, done, fill, go, logMark, logSince, main, messages, open, settle, sql } from "./lib.mjs";
const clean = async (p) => (await messages(p)).filter((m) => !m.startsWith("Connected"));
const inv = async () => (await sql`select count(*)::int n from team_invitations where organization_id=${ORG}`)[0].n;

const page = await open("admin", "/dashboard/settings/team");
const f = page.locator("main form").filter({ has: page.locator('[name="fullName"]') });
const add = f.getByRole("button", { name: "Add employee" });
let before = await inv();
await add.click(); await settle(page);
console.log("team empty: +", (await inv()) - before, await clean(page));
const email = `pw-${Date.now()}@example.test`;
await fill(f, { fullName: "PW Staff", email, roleOption: 1 });
before = await inv(); let from = logMark();
await add.dblclick(); await settle(page); await page.waitForTimeout(1000);
console.log("team filled: +", (await inv()) - before, await clean(page), page.errors.splice(0), logSince(from).slice(0, 300));
console.log("   ui:", (await main(page)).split("\n").filter((l) => /invit|email|link|sent|configured/i.test(l)).slice(0, 8).join(" / "));
console.log("   db:", await sql`select role_key, status, organization_id=${ORG} own from team_invitations where email=${email}`);

await go(page, "/dashboard/settings/branding");
console.log("branding controls:", await page.locator("main input, main select, main textarea").evaluateAll((e) => e.map((x) => `${x.name || x.getAttribute("aria-label") || x.id}:${x.type}`)));
const name = page.locator("main input:not([type])").first();
await name.fill("PW Brand");
from = logMark();
await page.getByRole("button", { name: "Save branding" }).dblclick(); await settle(page);
console.log("branding:", await clean(page), page.errors.splice(0), logSince(from).slice(0, 300));
await page.reload(); await settle(page);
console.log("   after reload:", await page.locator("main input:not([type])").first().inputValue());

await go(page, "/dashboard/inbox");
const href = await page.locator('main a[href*="c=owner"]').first().getAttribute("href");
await go(page, href);
const box = page.locator("main textarea").first();
const msgs = async () => (await sql`select count(*)::int n from owner_messages`)[0].n;
if (await box.count()) {
  const send = page.locator("main button").filter({ hasText: /Send|Reply/ }).last();
  console.log("inbox empty: send disabled =", await send.isDisabled());
  await box.fill("PW reply");
  before = await msgs(); from = logMark();
  await send.dblclick(); await settle(page);
  console.log("inbox reply: +", (await msgs()) - before, await clean(page), page.errors.splice(0), logSince(from).slice(0, 300));
  await page.reload(); await settle(page);
  console.log("   visible after reload:", (await main(page)).includes("PW reply"));
} else console.log("inbox: no reply box");

await go(page, "/dashboard/billing/upgrade");
console.log("billing:", page.url(), (await main(page)).split("\n").filter((l) => /not|configured|contact|upgrade|unavailable/i.test(l)).slice(0, 6).join(" / "), page.errors);
await done();
