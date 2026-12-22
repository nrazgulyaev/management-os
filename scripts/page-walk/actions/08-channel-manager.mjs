// Channel manager, availability and pricing preview: what a manager sees and what
// the buttons answer when nothing is connected.
import path from "node:path";
import { OUT } from "../env.mjs";
import { done, go, open, ORG, settle, sql } from "./lib.mjs";

let failed = 0;
const check = (name, ok, note = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${note}`);
};
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });

const [villa] = await sql`select v.id, v.name, v.unit_code from villas v join projects p on p.id = v.project_id where p.organization_id = ${ORG} and v.status not in ('archived','out_of_service') order by v.unit_code limit 1`;
await sql`insert into channel_connections (organization_id, villa_id, channel, external_property_id, status) values (${ORG}, ${villa.id}, 'booking_com', 'walk-ext', 'active') on conflict do nothing`;

const page = await open("admin");
page.setDefaultTimeout(30000); // the first page after a start is slow
let from = Date.now();
await go(page, "/dashboard/channels/manager");
console.log(`first open ${Date.now() - from} ms`);
from = Date.now();
await go(page, "/dashboard/channels/manager");
console.log(`second open ${Date.now() - from} ms`);
const text = async () => page.evaluate(() => (document.querySelector("main") ?? document.body).innerText);
await page.selectOption("#ari-channel", "booking_com").catch(() => {});
let t = await text();
check("the page does not speak of a simulation", !/simulat|deferred to launch/i.test(t));
check("the page says how many villas are connected", /1 of \d+ villas connected/i.test(t));
await shot(page, "channel-manager-1440");

const send = page.getByRole("button", { name: "Send now" }).first();
check("a connected villa can be sent", (await send.count()) === 1);
if (await send.count()) {
  await send.click();
  await settle(page);
  t = await text();
  check("sending without credentials says nothing was sent", /Not connected.*Nothing was sent/i.test(t));
}
await page.getByRole("button", { name: "Retry sync" }).first().click();
await settle(page);
check("a retry without credentials does not claim success", /Nothing was sent/i.test(await text()));
await shot(page, "channel-manager-after");

await page.setViewportSize({ width: 390, height: 844 });
await go(page, "/dashboard/channels/manager");
const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check("the page fits a phone", wide <= 0, `${wide}px`);
await shot(page, "channel-manager-390");
await page.setViewportSize({ width: 1440, height: 900 });

await go(page, "/dashboard/availability");
check("availability opens", /avail/i.test(await text()));
await shot(page, "availability-1440");
await go(page, "/dashboard/pricing/channel-push");
check("the pricing page calls itself a preview", /Channel preview/.test(await text()) && !/simulat/i.test(await text()));
await shot(page, "pricing-preview-1440");

await go(page, "/dashboard/front-office/requests");
await page.getByRole("button", { name: "New request" }).first().click();
await settle(page);
check("New request opens its form", (await page.getByRole("dialog").count()) === 1);
await go(page, "/dashboard/notifications/preferences");
await page.getByRole("button", { name: "Add preference" }).first().click();
await settle(page);
check("Add preference opens its form", (await page.getByRole("dialog").count()) === 1);
check("no browser errors", page.errors.length === 0, page.errors.slice(0, 4).join(" | "));

console.log(failed ? `${failed} FAILED` : "ALL PASS");
await done();
process.exitCode = failed ? 1 : 0;
