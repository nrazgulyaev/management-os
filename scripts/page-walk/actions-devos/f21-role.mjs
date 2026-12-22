// The same buttons pressed by a restricted account: a refusal, never a crash.
// Usage: node f21-role.mjs site_supervisor|technician   (restores the admin role)
import { done, fill, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text, settle, fx } from "./lib.mjs";
const mode = process.argv[2];
const A = fx.personas.admin.appUserId;
const saved = await rows(sql`select * from user_roles where user_id = ${A}`);
try {
  await sql`delete from user_roles where user_id = ${A}`;
  if (mode === "site_supervisor") await sql`insert into app_user_roles (user_id, role_key, scope) values (${A}, 'site_supervisor', 'global')`;
  else await sql`insert into user_roles (user_id, role_id) select ${A}, id from roles where key = ${mode}`;
  const tag = Date.now().toString(36);
  const attempt = async (name, url, table, run) => {
    try {
      const page = await open(url);
      const before = (await rows(sql`select count(*)::int n from ${sql(table)}`))[0].n;
      markLog();
      await run(page);
      await page.waitForTimeout(2500);
      const after = (await rows(sql`select count(*)::int n from ${sql(table)}`))[0].n;
      const t = (await text(page)).replace(/\s+/g, " ");
      report(`${mode}: ${name}`, !/went wrong|Application error/i.test(t), `added=${after - before} at=${page.url().replace(/^.*3241/, "").slice(0, 60)} ${t.match(/.{0,60}(permission|not allowed|internal access|no access|not available).{0,80}/i)?.[0] ?? (await notice(page))}`);
      await page.close();
    } catch (e) { report(`${mode}: ${name}`, false, e.message.split("\n").slice(0, 2).join(" ")); }
  };
  await attempt("new lead", "/development-os/sales/new", "contacts", async (p) => { if (!(await p.locator("[name=fullName]").count())) { console.log("  no form:", (await text(p)).replace(/\s+/g, " ").slice(0, 200)); return; } await p.locator("[name=fullName]").fill("Role " + tag); await p.locator("[name=email]").fill(`role-${tag}@example.test`); await p.getByRole("button", { name: "Add lead" }).click(); });
  await attempt("new vendor", "/development-os/vendors/new", "vendors", async (p) => { for (const i of await p.locator("main input[required]").all()) await i.fill("V" + tag); console.log("  buttons:", await p.locator("main button").allInnerTexts()); await p.getByRole("button", { name: "Create vendor" }).click({ timeout: 4000 }).catch((e) => console.log(e.message.slice(0, 100))); await p.waitForTimeout(2500); console.log("  vendor:", (await notice(p)), await p.locator("main input:invalid").count(), p.url().slice(-60)); });
} finally {
  await sql`delete from app_user_roles where user_id = ${A} and role_key = 'site_supervisor'`;
  await sql`delete from user_roles where user_id = ${A}`;
  for (const r of saved) await sql`insert into user_roles ${sql(r)}`;
  console.log("restored roles", saved.length);
  await done();
}
