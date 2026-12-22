// Construction: punch snag, site report draft, valuation rebuild.
import { done, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text, settle } from "./lib.mjs";
const n = async (t) => (await rows(sql`select count(*)::int n from ${sql(t)} where organization_id = ${ORG}`))[0].n;
const tag = Date.now().toString(36);

const p = await open("/development-os/punch-list");
await press(p, "Single snag");
report("punch snag (empty description) blocked", await p.getByRole("button", { name: "Add snag" }).isDisabled());
await p.locator("main textarea").first().fill("Cracked tile " + tag);
let b = await n("punch_items"); markLog();
await p.getByRole("button", { name: "Add snag" }).dblclick(); await p.waitForTimeout(3000);
report("punch snag (double click)", (await n("punch_items")) === b + 1, `${(await n("punch_items")) - b} ${await notice(p)} ${newLog()}`);
await p.reload(); await settle(p);
report("punch snag persists", (await text(p)).includes("Cracked tile " + tag));

const s = await open("/development-os/site-reports/new");
const proj = await s.locator("[name=projectId] option").evaluateAll((o) => o.map((x) => x.value));
const used = (await rows(sql`select project_id id from site_reports where report_date = '2026-12-19'`)).map((r) => r.id);
await s.locator("[name=projectId]").selectOption(proj.find((x) => !used.includes(x)));
await s.locator("[name=reportDate]").fill("2026-12-19");
await s.locator("[name=totalWorkersPresent]").fill("-3");
b = await n("site_reports");
await s.getByRole("button", { name: "Save draft" }).click(); await s.waitForTimeout(2000);
report("site report (negative workers)", (await n("site_reports")) === b, `invalid=${await s.locator("main input:invalid").count()} ${await notice(s)}`);
await s.locator("[name=totalWorkersPresent]").fill("7"); await s.locator("[name=summary]").fill("Slab poured " + tag);
markLog(); await s.getByRole("button", { name: "Save draft" }).dblclick(); await s.waitForTimeout(4000);
report("site report create (double click)", (await n("site_reports")) === b + 1, `${(await n("site_reports")) - b} ${s.url().replace(/^.*3241/, "")} ${await notice(s)} ${newLog()}`);
console.log((await text(s)).replace(/\s+/g, " ").slice(0, 400), "| file inputs:", await s.locator("input[type=file]").count());

const v = await open("/development-os/inventory/valuation");
markLog(); await press(v, "Rebuild valuation from movements", { dbl: true });
await v.waitForTimeout(2000);
report("rebuild valuation (double click)", !/went wrong|Application error/i.test(await text(v)), `dialog=${v.lastDialog} ${(await text(v)).replace(/\s+/g, " ").match(/.{0,60}(rebuilt|recomputed|updated).{0,100}/i)?.[0]} ${await notice(v)} ${newLog()}`);

const i = await open("/development-os/invoices");
const send = i.getByRole("button", { name: "Send", exact: true }).first();
if (await send.count()) { await send.click(); await i.waitForTimeout(4000); report("invoice send says it was not emailed", /NOT emailed/.test(await text(i)), (await text(i)).replace(/\s+/g, " ").match(/.{0,80}NOT emailed.{0,60}/)?.[0] ?? (await notice(i))); }
else console.log("no draft invoice left");
for (const pg of [p, s, v, i]) if (pg.errors.length) console.log([...new Set(pg.errors)].slice(0, 4));
await done();
