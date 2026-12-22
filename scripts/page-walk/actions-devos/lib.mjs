// Helpers for the Development OS / investor / buyer action flows. Needs
// serve.mjs running. LOCAL DATABASE ONLY (localDatabaseUrl refuses others).
import { readFileSync, appendFileSync, statSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import postgres from "postgres";
import { APP, OUT, localDatabaseUrl } from "../env.mjs";

export const fx = JSON.parse(readFileSync(path.join(OUT, "fixtures.json"), "utf8"));
export const sql = postgres(localDatabaseUrl(), { max: 2, onnotice: () => {} });
export const ORG = fx.orgs.rich;
const logFile = path.join(OUT, "server-actions-devos.log");

let browser;
const contexts = {};
export async function contextFor(persona) {
  browser ??= await chromium.launch();
  if (contexts[persona]) return contexts[persona];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (persona !== "anon") {
    const cookies = JSON.parse(readFileSync(path.join(OUT, "cookies.json"), "utf8"));
    await ctx.addCookies([{ ...cookies[persona], url: APP }]);
  }
  if (!process.env.NOROUTE) await ctx.route((u) => !["localhost", "127.0.0.1"].includes(u.hostname), (r) => r.abort());
  ctx.setDefaultTimeout(8_000);
  return (contexts[persona] = ctx);
}

export async function open(url, persona = "admin") {
  const page = await (await contextFor(persona)).newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on("console", (m) => { if (m.type() === "error" && !/_vercel|ERR_FAILED|status of 404/.test(m.text())) page.errors.push(`console: ${m.text().slice(0, 300)}`); });
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("/_vercel/")) page.errors.push(`http ${r.status()} ${r.request().method()} ${r.url().replace(APP, "")}`); });
  page.on("dialog", (d) => { page.lastDialog = d.message(); d.accept(); });
  await goto(page, url);
  return page;
}
export async function goto(page, url) {
  await page.goto(APP + url, { waitUntil: "load", timeout: 30_000 });
  await settle(page);
}
export async function settle(page, ms = 700) {
  await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => {});
  await page.waitForTimeout(ms);
}
export const text = (page) => page.locator("main").first().innerText().catch(() => page.locator("body").innerText());

/** Everything a user can fill or press, as one line each. */
export async function dump(page, root = "body") {
  return page.evaluate((root) => {
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    const scope = document.querySelector(root) ?? document.body;
    return [...scope.querySelectorAll("form, input, select, textarea, button, a[href]")].flatMap((e) => {
      if (e.tagName === "FORM") return ["-- form"];
      if (e.type === "hidden") return [`  hidden ${e.name}=${String(e.value).slice(0, 40)}`];
      if (!vis(e) || e.closest("nav, aside:not([role=dialog])")) return [];
      if (e.tagName === "A") return [`a "${e.innerText.trim().slice(0, 40)}" -> ${e.getAttribute("href")}`];
      if (e.tagName === "BUTTON") return [`button "${(e.innerText || e.getAttribute("aria-label") || e.title || "").trim().slice(0, 50)}" type=${e.type}${e.disabled ? " DISABLED" : ""}${e.title ? ` title="${e.title}"` : ""}`];
      const label = (e.labels?.[0]?.innerText || e.getAttribute("aria-label") || e.closest("div")?.querySelector("label")?.innerText || "").trim().split("\n")[0].slice(0, 40);
      const opts = e.tagName === "SELECT" ? ` [${[...e.options].slice(0, 5).map((o) => `${o.value.slice(0, 36)}:${o.text.slice(0, 20)}`).join(" | ")}]` : "";
      return [`${e.tagName.toLowerCase()} name=${e.name} type=${e.type} "${label}" ph="${e.placeholder ?? ""}"${e.required ? " req" : ""}${e.disabled ? " DISABLED" : ""}${e.value ? ` val=${String(e.value).slice(0, 30)}` : ""}${opts}`];
    }).join("\n");
  }, root);
}

/** Fill controls by name inside `root`. Selects accept a value or {index}. */
export async function fill(page, values, root = "body") {
  for (const [name, v] of Object.entries(values)) {
    const el = page.locator(root).locator(`[name="${name}"]:not([type=hidden])`).first();
    const tag = await el.evaluate((e) => (e.tagName === "SELECT" ? "select" : e.type));
    if (tag === "select") await el.selectOption(typeof v === "object" ? v : String(v));
    else if (tag === "checkbox" || tag === "radio") await el.setChecked(!!v);
    else if (tag === "file") await el.setInputFiles(v);
    else await el.fill(String(v));
  }
}

export const count = async (table, where = sql`organization_id = ${ORG}`) => (await sql`select count(*)::int n from ${sql(table)} where ${where}`)[0].n;
export const rows = (q) => q.then((r) => [...r]);

let logAt = 0;
export function markLog() { logAt = statSync(logFile).size; }
export function newLog() {
  return readFileSync(logFile).subarray(logAt).toString().split("\n")
    .filter((l) => /error|Error|digest|violates|PostgresError/i.test(l)).slice(0, 8).map((l) => l.slice(0, 300)).join("\n");
}

export function report(flow, ok, detail = "") {
  const line = `${ok ? "PASS" : "FAIL"} ${flow}${detail ? ` :: ${detail}` : ""}`;
  console.log(line);
  appendFileSync(path.join(OUT, "actions-devos.results.txt"), line + "\n");
}
export async function done() {
  await browser?.close();
  await sql.end();
}

export async function press(page, name, { dbl = false, root = "body" } = {}) {
  const b = page.locator(root).getByRole("button", { name }).first();
  if (dbl) await b.dblclick(); else await b.click();
  await page.waitForTimeout(1200);
  await settle(page);
}
/** What the screen says after a submit: URL plus the end of the main text. */
export async function says(page, n = 300) {
  const t = (await text(page)).replace(/\s+/g, " ");
  const hit = t.match(/[^.]{0,120}(error|couldn|could not|went wrong|invalid|required|fail|not allowed|permission|already)[^.]{0,160}/i)?.[0] ?? "";
  return `[${page.url().replace(/^https?:\/\/[^/]+/, "").slice(0, n)}] ${hit.trim().slice(0, n)}`;
}

/** Error / notice text shown anywhere: danger-styled, role=alert, or an open dialog's message. */
export async function notice(page) {
  const t = await page.evaluate(() => [...document.querySelectorAll("[role=alert], [class*=danger], [class*=error], [class*=warn]")]
    .filter((e) => e.getClientRects().length && e.tagName !== "BUTTON" && !e.closest("nav"))
    .map((e) => e.innerText.trim()).filter((t) => t.length > 3 && t.length < 600));
  return [...new Set(t)].join(" | ").replace(/\s+/g, " ").slice(0, 300);
}
