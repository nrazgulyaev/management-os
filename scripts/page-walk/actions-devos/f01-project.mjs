// Create a project: valid, invalid, double click, name already used by another tenant, non-latin name.
import { done, fill, goto, markLog, newLog, open, report, rows, settle, sql, ORG, fx, text } from "./lib.mjs";
const create = async (page, v, dbl = false) => {
  await goto(page, "/development-os/projects/create");
  const d = "[role=dialog]";
  await fill(page, v, d);
  const b = page.locator(d).getByRole("button", { name: /Create project|Creating/ });
  if (dbl) await b.dblclick(); else await b.click();
  await page.waitForURL((u) => !u.pathname.endsWith("/create"), { timeout: 8000 }).catch(() => {}); await settle(page, 1500);
};
const named = (n) => rows(sql`select id, slug, name, location, organization_id from projects where name = ${n}`);
const stamp = Date.now().toString(36);
const page = await open("/development-os/projects/create");

const name = `Action Villas ${stamp}`;
markLog();
await create(page, { name, location: "Bingin, Bali", landAreaSqm: "4200" }, true);
let r = await named(name);
await page.reload(); await settle(page);
report("project create (double click)", r.length === 1 && r[0].organization_id === ORG && page.url().includes(r[0].slug) && (await text(page)).includes(name), `rows=${r.length} url=${page.url()} ${newLog()}`);

await create(page, { name: "X", location: "Y" });
const d = page.locator("[role=dialog]");
const msg = (await d.count()) ? await d.innerText() : "";
report("project create (too short)", /at least|invalid|required|characters/i.test(msg) && (await named("X")).length === 0, msg.replace(/\n/g, " ").slice(-220));

await create(page, { name: `Neg ${stamp}`, location: "Bali", landAreaSqm: "-5" });
report("project create (negative area)", (await named(`Neg ${stamp}`)).length === 0, (await d.count()) ? (await d.innerText()).replace(/\n/g, " ").slice(-160) : page.url());

const [theirs] = await rows(sql`select name from projects where organization_id = ${fx.orgs.other} and slug <> '' order by created_at limit 1`);
const shared = `Shared Name ${stamp}`;
await sql`insert into projects (organization_id, slug, name, location, status, management_status) values (${fx.orgs.other}, ${shared.toLowerCase().replaceAll(" ", "-")}, ${shared}, 'Bali', 'planning', 'onboarding')`;
await create(page, { name: shared, location: "Bali" });
r = (await named(shared)).filter((x) => x.organization_id === ORG);
report("project create (name used by another company)", r.length === 1 && page.url().includes(r[0].slug), `${r[0]?.slug} ${page.url()}`);

for (const n of [`Вилла Море ${stamp}`, `Вилла Горы ${stamp}`, "Море"]) {
  await create(page, { name: n, location: "Bali" });
  r = (await named(n)).filter((x) => x.organization_id === ORG);
  report(`project create (non-latin ${n})`, r.length >= 1 && r[0].slug.length > 0 && page.url().endsWith(r[0].slug), `slug=${JSON.stringify(r[0]?.slug)} url=${page.url()} ${(await d.count()) ? (await d.innerText()).replace(/\n/g, " ").slice(-160) : ""}`);
}
if (page.errors.length) console.log(page.errors.slice(0, 5));
await done();
