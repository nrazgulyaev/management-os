// Helpers for the browser action suite. LOCAL DATABASE ONLY (see ../env.mjs).
// Needs seed.mts + build.mjs, and `serve.mjs` running.
import { readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import postgres from "postgres";
import { APP, OUT, localDatabaseUrl } from "../env.mjs";
import { sessionCookie } from "../fake-supabase.mjs";

export { APP };
export const fx = JSON.parse(readFileSync(path.join(OUT, "fixtures.json"), "utf8"));
export const sql = postgres(localDatabaseUrl(), { max: 2, onnotice: () => {} });
export const ORG = fx.orgs.rich;

const LOG = path.join(OUT, "server-actions.log");
export const logMark = () => readFileSync(LOG, "utf8").length;
export const logSince = (from) =>
  readFileSync(LOG, "utf8")
    .slice(from)
    .split("\n")
    .filter((l) => /\[pg-error\]|⨯|\berror\b|Error:|Failed query|PostgresError|"level":"error"/i.test(l))
    .join("\n")
    .slice(0, 1500);

let browser;
const contexts = {};
export async function open(persona = "admin", url) {
  browser ??= await chromium.launch();
  if (!contexts[persona]) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    if (persona !== "anon") {
      const p = fx.personas[persona];
      await ctx.addCookies([{ ...sessionCookie(p.sub, p.email), url: APP }]);
    }
    // nothing leaves the machine
    await ctx.route((u) => !["localhost", "127.0.0.1"].includes(u.hostname), (r) => r.abort());
    contexts[persona] = ctx;
  }
  const page = await contexts[persona].newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000); // the first page after a server start is slow
  page.errors = [];
  page.dialogs = [];
  page.on("dialog", (d) => { page.dialogs.push(d.message()); d.accept(d.type() === "prompt" ? "page walk" : undefined).catch(() => {}); });
  page.on("pageerror", (e) => page.errors.push("pageerror: " + e.message.slice(0, 300)));
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("_vercel")) page.errors.push(`http ${r.status()} ${r.url().replace(APP, "")}`); });
  if (url) await go(page, url);
  return page;
}

export async function settle(page) {
  await page.waitForTimeout(350);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(250);
}

export async function go(page, url) {
  await page.goto(APP + url, { waitUntil: "load" });
  await settle(page);
}

/** Set form controls by name inside `scope` (a locator). */
export async function fill(scope, values) {
  for (const [name, value] of Object.entries(values)) {
    const el = scope.locator(`[name="${name}"]`).first();
    const { tag, type } = await el.evaluate((n) => ({ tag: n.tagName, type: n.type }));
    if (tag === "SELECT") await el.selectOption(typeof value === "number" ? { index: value } : value);
    else if (type === "checkbox") await el.setChecked(Boolean(value));
    else if (type === "radio") await scope.locator(`[name="${name}"][value="${value}"]`).check();
    else await el.fill(String(value));
  }
}

/** Visible text of the page's main area. */
export const main = async (page) => (await page.locator("body").innerText()).replace(/\n{2,}/g, "\n");

/** Lines that look like the UI reporting an outcome. */
export async function messages(page) {
  return page.evaluate(() => {
    const out = new Set();
    for (const el of document.querySelectorAll('[role="alert"],[role="status"],[data-sonner-toast],.text-danger,.text-success,[class*="border-danger"],[class*="border-success"],[class*="border-warn"],.banner,.alert')) {
      const t = el.innerText?.trim();
      if (t && t.length > 1 && t.length < 300) out.add(t.replace(/\n/g, " "));
    }
    for (const el of document.querySelectorAll("input,select,textarea")) if (!el.validity.valid && el.form?.matches(":has(:user-invalid)")) out.add(`native ${el.name}: ${el.validationMessage}`);
    return [...out].slice(0, 8);
  });
}

export async function done() {
  await browser?.close();
  await sql.end();
}

/** A signed-in staff member of the rich company holding one role. */
export async function rolePersona(roleKey) {
  const email = `${roleKey.replace(/_/g, "-")}@kestrel.example.test`;
  let [u] = await sql`select auth_user_id from app_users where email=${email}`;
  if (!u) {
    const [a] = await sql`insert into auth.users (id) values (gen_random_uuid()) returning id`;
    const [row] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${a.id}, ${email}, ${"Kestrel " + roleKey}, ${ORG}) returning id, auth_user_id`;
    await sql`insert into user_roles (user_id, role_id) select ${row.id}, id from roles where key=${roleKey}`;
    u = row;
  }
  fx.personas[roleKey] = { sub: u.auth_user_id, email };
  return roleKey;
}
