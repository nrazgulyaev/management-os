// A housekeeper opens and submits things the role does not include: each must be
// refused in words, with nothing written.
import { APP, done, go, logMark, logSince, main, messages, open, rolePersona, settle, sql } from "./lib.mjs";
import { autofill } from "./autofill.mjs";

const who = await rolePersona("housekeeper");
const counts = async () => (await sql`select (select count(*) from bookings)::int b, (select count(*) from expense_lines)::int e, (select count(*) from guests)::int g,
  (select count(*) from owners)::int o, (select count(*) from villas)::int v, (select count(*) from payout_batches)::int p, (select count(*) from team_invitations)::int t,
  (select count(*) from villa_calendar_blocks)::int k, (select count(*) from operation_tasks)::int ot, (select count(*) from rate_plans)::int r`)[0];
const page = await open(who);
for (const url of ["/dashboard/bookings/new", "/dashboard/finance/expenses/new", "/dashboard/finance/payouts/new", "/dashboard/guests/new", "/dashboard/owners/new",
  "/dashboard/villas/new", "/dashboard/availability/blocks/new", "/dashboard/bookings/rates/new", "/dashboard/operations/tasks/new", "/dashboard/settings/team", "/dashboard/finance", "/dashboard/settings/branding"]) {
  await go(page, url);
  const form = page.locator("main form").filter({ has: page.locator("input:not([type=hidden]), select, textarea") }).last();
  let result = "no form";
  if (await form.count()) {
    const before = await counts();
    const from = logMark();
    await autofill(form, "role");
    await form.locator("button[type=submit], button:not([type])").last().click({ timeout: 4000 }).catch((e) => (result = "button: " + e.message.split("\n")[0]));
    await settle(page);
    const after = await counts();
    const wrote = Object.keys(after).filter((k) => after[k] !== before[k]);
    result = `wrote=[${wrote}] msg=${JSON.stringify((await messages(page)).filter((m) => !m.startsWith("Connected")))} ${logSince(from).split("\n")[0] ?? ""}`;
  }
  console.log(`## ${url} -> ${page.url().replace(APP, "")}\n   ${result}\n   h1: ${(await page.locator("h1").first().innerText().catch(() => "-")).replace(/\n/g, " ")}${/permission|not authori[sz]ed|no access|don't have access|restricted/i.test(await main(page)) ? " (page says no access)" : ""}`);
  page.errors.splice(0);
}
await done();
