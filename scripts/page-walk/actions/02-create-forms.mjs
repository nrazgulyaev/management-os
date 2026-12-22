// Every "new record" page: submit empty, then fill it and double click.
//   node 02-create-forms.mjs [regex]     (REQUIRED_ONLY=1: leave optional fields empty)
import { execFileSync } from "node:child_process";
import { APP, ORG, done, go, logMark, logSince, messages, open, settle, sql } from "./lib.mjs";
import { autofill } from "./autofill.mjs";
import { ROOT } from "../env.mjs";

const only = process.argv[2];
const routes = execFileSync("find", ["src/app/(dashboard)", "-path", "*new/page.tsx"], { cwd: ROOT, encoding: "utf8" })
  .split("\n").filter(Boolean).map((f) => f.replace("src/app/(dashboard)", "").replace("/page.tsx", "")).sort()
  .filter((r) => !only || new RegExp(only).test(r));
const tables = (await sql`select t.table_name t, bool_or(c.column_name='organization_id') org from information_schema.tables t join information_schema.columns c using (table_schema, table_name) where t.table_schema='public' and t.table_type='BASE TABLE' group by 1`);
const countSql = tables.map((t) => `select '${t.t}' t, count(*)::int n, ${t.org ? `count(*) filter (where organization_id is distinct from '${ORG}')::int` : "0"} foreign_n from "${t.t}"`).join(" union all ");
const snapshot = async () => Object.fromEntries((await sql.unsafe(countSql)).map((r) => [r.t, r]));
const NOISE = /audit|platform_events|rate_limit|sessions|login/;
const diff = (a, b) => Object.values(b).filter((r) => r.n !== a[r.t].n && !NOISE.test(r.t)).map((r) => `${r.t}+${r.n - a[r.t].n}${r.foreign_n !== a[r.t].foreign_n ? "(OTHER/NULL ORG)" : ""}`).join(" ");

for (const route of routes) {
  const tag = Math.random().toString(36).slice(2, 7);
  const page = await open("admin");
  try {
    await go(page, route);
    const form = page.locator("main form, form").filter({ has: page.locator("button[type=submit], button:not([type])") }).filter({ has: page.locator("input:not([type=hidden]), select, textarea") }).last();
    if (!(await form.count())) { console.log(`## ${route}: NO FORM\n   ${(await page.locator("body").innerText()).slice(-500)}`); continue; }
    const submit = form.locator("button[type=submit], button:not([type])").last();
    let from = logMark();
    let before = await snapshot();
    await submit.click();
    await settle(page);
    const empty = { diff: diff(before, await snapshot()), url: page.url().replace(APP, ""), msg: (await messages(page)).filter((m) => !m.startsWith("Connected")) };
    let log = logSince(from);
    console.log(`## ${route}\n   empty: rows=[${empty.diff}] stayed=${empty.url === route} msg=${JSON.stringify(empty.msg)}${log ? "\n   LOG " + log.slice(0, 500) : ""}`);
    if (empty.url !== route) await go(page, route);
    page.errors.splice(0);
    await autofill(form, tag, { requiredOnly: Boolean(process.env.REQUIRED_ONLY) });
    from = logMark();
    before = await snapshot();
    await submit.dblclick({ timeout: 5000 });
    await settle(page); await settle(page);
    log = logSince(from);
    const after = diff(before, await snapshot());
    console.log(`   filled: rows=[${after}] url=${page.url().replace(APP, "")} msg=${JSON.stringify((await messages(page)).filter((m) => !m.startsWith("Connected")))} errors=${JSON.stringify(page.errors)}${log ? "\n   LOG " + log.slice(0, 700) : ""}`);
    // the same values again: a duplicate must be refused in words, never a crash
    await go(page, route);
    page.errors.splice(0);
    await autofill(form, tag, { requiredOnly: Boolean(process.env.REQUIRED_ONLY) });
    from = logMark();
    before = await snapshot();
    await submit.click({ timeout: 5000 });
    await settle(page);
    console.log(`   again: rows=[${diff(before, await snapshot())}] stayed=${page.url().replace(APP, "") === route} msg=${JSON.stringify((await messages(page)).filter((m) => !m.startsWith("Connected")))}${page.errors.length ? " errors=" + JSON.stringify(page.errors) : ""}`);
  } catch (e) {
    console.log(`## ${route}: SCRIPT ${e.message.split("\n").slice(0, 3).join(" ")}`);
  }
  await page.close();
}
await done();
