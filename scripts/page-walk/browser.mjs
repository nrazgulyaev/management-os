// Loads pages in a real Chromium: console errors, uncaught exceptions,
// hydration failures, failed requests. Covers every page added or changed since
// --since=<commit> (default: the last commit before wave 6) plus each product's
// navigation. Run after walk.mjs (it reuses its real-id URLs).
//   DATABASE_URL=... node scripts/page-walk/browser.mjs [--since=9f944a38] [--only=<regex>]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { APP, OUT, ROOT } from "./env.mjs";
import { sessionCookie } from "./fake-supabase.mjs";
import { startServers } from "./servers.mjs";
import { listRoutes } from "./routes.mjs";

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const since = arg("since") ?? "9f944a38";
const only = arg("only");
const fx = JSON.parse(readFileSync(path.join(OUT, "fixtures.json"), "utf8"));
const { results } = JSON.parse(readFileSync(path.join(OUT, "results.json"), "utf8"));
const changed = new Set(
  execFileSync("git", ["diff", "--name-only", since, "HEAD", "--", "src/app/**/page.tsx"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean),
);
const routes = listRoutes();

const targets = new Map(); // "persona url" -> {persona, url, why}
const add = (persona, url, why) => targets.set(`${persona} ${url}`, { persona, url, why });
const walked = (pattern) => results.find((r) => r.pattern === pattern && (r.kind === "static" || r.kind === "real-id") && !["rich", "other"].includes(r.persona) && r.persona !== "empty");
const notLoaded = [];
for (const r of routes.filter((r) => changed.has(r.file))) {
  const hit = walked(r.pattern);
  if (hit) add(hit.persona, hit.url, "changed");
  else notLoaded.push(r.pattern);
}

const server = await startServers("server-browser.log");
const browser = await chromium.launch();
const contexts = {};
async function contextFor(persona) {
  if (contexts[persona]) return contexts[persona];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (persona !== "anon") {
    const c = sessionCookie(fx.personas[persona].sub, fx.personas[persona].email);
    await ctx.addCookies([{ ...c, url: APP }]);
  }
  // nothing leaves the machine
  await ctx.route((u) => !["localhost", "127.0.0.1"].includes(u.hostname), (route) => route.abort());
  return (contexts[persona] = ctx);
}

// each product's navigation, read from the rendered shell
for (const [persona, home] of [
  ["admin", "/dashboard"], ["admin", "/development-os"], ["admin", "/field"], ["platform", "/platform"],
  ["investor", "/investor-portal"], ["owner", "/owner"], ["buyer", "/buyer-portal"], ["anon", `/stay/${fx.tokens.stay}`], ["anon", "/"],
]) {
  if (persona === "buyer" && !fx.personas.buyer) continue;
  const page = await (await contextFor(persona)).newPage();
  await page.goto(APP + home, { waitUntil: "load" }).catch(() => {});
  const hrefs = await page.$$eval("nav a[href^='/'], aside a[href^='/']", (as) => as.map((a) => a.getAttribute("href")));
  add(persona, home, "nav");
  for (const h of hrefs) add(persona, h.split("#")[0], "nav");
  await page.close();
}

const list = [...targets.values()].filter((t) => !only || new RegExp(only).test(t.url));
console.log("browser targets:", list.length, "| changed pages without a loadable URL:", notLoaded);
const out = [];
for (const { persona, url, why } of list) {
  const page = await (await contextFor(persona)).newPage();
  const errors = [];
  // local artefacts: Vercel insights only exists on Vercel; outside hosts are blocked here
  page.on("console", (m) => { if (m.type() === "error" && !/_vercel|ERR_FAILED|status of 404/.test(`${m.text()} ${m.location().url}`)) errors.push(`console: ${m.text().slice(0, 600)} ${m.location().url}`); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 600)}`));
  page.on("response", (r) => { if (r.status() >= 400 && new URL(r.url()).hostname === "localhost" && !r.url().includes("/_vercel/")) errors.push(`http ${r.status()}: ${r.url()}`); });
  let text = "";
  try {
    await page.goto(APP + url, { waitUntil: "load", timeout: 30_000 });
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    text = await page.locator("body").innerText();
  } catch (e) {
    errors.push(`navigation: ${e.message.split("\n")[0]}`);
  }
  const boundary = /Application error|Something went wrong|This page couldn.t load|couldn.t be loaded/i.exec(text)?.[0];
  if (boundary) errors.push(`boundary: ${boundary}`);
  out.push({ persona, url, why, finalUrl: page.url().replace(APP, ""), errors });
  await page.close();
}
await browser.close();
server.stop();
writeFileSync(path.join(OUT, only ? "browser.only.json" : "browser.json"), JSON.stringify({ out, notLoaded }, null, 1));
const bad = out.filter((o) => o.errors.length);
console.log(`loaded ${out.length} pages (${out.filter((o) => o.why === "changed").length} changed); with errors: ${bad.length}`);
for (const o of bad) console.log(o.persona, o.url, "\n   " + [...new Set(o.errors)].slice(0, 4).join("\n   "));
process.exit(0);
