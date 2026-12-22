// Project records: change order, work package, risk, permit, RFI, BOQ.
import { done, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text, settle } from "./lib.mjs";
const S = "cpalphayx4qn7750601";
const [pr] = await rows(sql`select id from projects where slug = ${S}`);
const tag = Date.now().toString(36).toUpperCase();
const base = `/development-os/projects/${S}`;
const n = async (t) => (await rows(sql`select * from ${sql(t)} order by ${t === "rfis" ? sql`id` : sql`created_at`} desc`));
const ph = (page, p) => page.getByPlaceholder(p, { exact: true }).first();
async function flow(name, table, url, { openBtn, submit, fillForm }) {
  try {
    const page = await open(url);
    if (openBtn) await press(page, openBtn);
    const before = (await n(table)).length;
    await page.getByRole("button", { name: submit, exact: true }).first().click({ timeout: 3000 }).catch(() => {});
    await settle(page, 800);
    const invalid = await page.locator("input:invalid, textarea:invalid, select:invalid").count();
    report(`${name} (empty)`, (await n(table)).length === before, `required=${invalid} ${await notice(page)}`);
    await goto(page, url);
    if (openBtn) await press(page, openBtn);
    await fillForm(page);
    markLog();
    await page.getByRole("button", { name: submit, exact: true }).first().dblclick();
    await page.waitForTimeout(3000);
    const after = await n(table);
    report(`${name} create (double click)`, after.length === before + 1 && (after[0].organization_id === undefined || after[0].organization_id === ORG), `${after.length - before} org=${after[0]?.organization_id === undefined ? "n/a" : after[0].organization_id === ORG} ${page.url().replace(/^.*3241/, "")} ${await notice(page)} ${newLog()}`);
  } catch (e) { report(name, false, e.message.split("\n").slice(0, 3).join(" ")); }
}
if (process.env.ONLY !== "rfi") await flow("change order", "change_orders", `${base}/change-orders/new`, { submit: "Submit change order", fillForm: async (p) => {
  await ph(p, "Add second-floor balcony to Villa A").fill("CO " + tag); await ph(p, "Why is this change being requested?").fill("Buyer asked for it");
  await ph(p, "What exactly changes? Drawings, materials, deliverables...").fill("Adds a balcony"); await p.locator("main input[type=number]").first().fill("1500.50"); } });
if (process.env.ONLY !== "rfi") await flow("work package", "work_packages", `${base}/work-packages/new`, { submit: "Create work package", fillForm: async (p) => {
  await ph(p, "WP-01").fill("WP-" + tag); await ph(p, "Foundation works").fill("Foundations " + tag); } });
if (process.env.ONLY !== "rfi") await flow("risk", "project_risks", `${base}/risks/new`, { submit: "Log risk", fillForm: async (p) => {
  await ph(p, "Pool excavation may hit aquifer").fill("Risk " + tag); await p.locator("main textarea").first().fill("Water table is high here"); } });
if (process.env.ONLY !== "rfi") await flow("permit", "project_permits", `${base}/permits`, { openBtn: "+ New permit", submit: "Create permit", fillForm: async (p) => { await ph(p, "PBG — Villa cluster A").fill("PBG " + tag); } });
await flow("RFI", "rfis", `${base}/rfis`, { openBtn: "Compose RFI", submit: "Open RFI", fillForm: async (p) => { await p.locator("textarea").first().fill("Which rebar diameter for the pool slab? " + tag); } });
if (process.env.ONLY !== "rfi") await flow("BOQ", "boq_documents", `/development-os/boq/new`, { submit: "Create BOQ", fillForm: async (p) => {
  await ph(p, "BOQ-ETV-2026-001").fill("BOQ-" + tag); await ph(p, "Eternal Villas — main works").fill("Works " + tag); await p.locator("main select").first().selectOption(pr.id); } });
await done();
