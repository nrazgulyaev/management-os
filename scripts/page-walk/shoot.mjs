// Screenshots of walked pages, in parallel, against a server started here.
//   DATABASE_URL=... node scripts/page-walk/shoot.mjs --out=<dir> [--only=<regex of url>] [--width=1440] [--full] [--persona=empty]
// Needs fixtures.json (seed.mts) and results.json (walk.mjs) for pages with ids.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { APP, OUT } from "./env.mjs";
import { sessionCookie } from "./fake-supabase.mjs";
import { startServers } from "./servers.mjs";
import { listRoutes } from "./routes.mjs";

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const only = new RegExp(arg("only") ?? ".");
const width = Number(arg("width") ?? 1440);
const dir = path.resolve(arg("out") ?? path.join(OUT, "shots"));
mkdirSync(dir, { recursive: true });
const fx = JSON.parse(readFileSync(path.join(OUT, "fixtures.json"), "utf8"));

const personaFor = (p) =>
  /^\/(dashboard|development-os|field)(\/|$)/.test(p) ? (arg("persona") ?? "admin")
  : p.startsWith("/platform") ? "platform"
  : p.startsWith("/investor-portal") ? "investor"
  : /^\/owner(\/|$)/.test(p) ? "owner"
  : p.startsWith("/buyer-portal") && fx.personas.buyer ? "buyer" : "anon";

const targets = new Map();
for (const r of listRoutes()) if (!r.params.length) targets.set(r.pattern, personaFor(r.pattern));
const resultsFile = path.join(OUT, "results.json");
if (existsSync(resultsFile)) {
  const seen = new Set();
  for (const r of JSON.parse(readFileSync(resultsFile, "utf8")).results) {
    if (r.kind !== "real-id" || r.persona === "other" || seen.has(r.pattern)) continue;
    seen.add(r.pattern);
    targets.set(r.url, personaFor(r.url));
  }
}
const list = [...targets].filter(([u]) => only.test(u));
const server = process.argv.includes("--no-server") ? null : await startServers("server-shoot.log");
const browser = await chromium.launch();
const ctxs = {};
async function ctxFor(persona) {
  if (ctxs[persona]) return ctxs[persona];
  const ctx = await browser.newContext({ viewport: { width, height: width < 700 ? 844 : 900 }, reducedMotion: "reduce" });
  if (persona !== "anon") await ctx.addCookies([{ ...sessionCookie(fx.personas[persona].sub, fx.personas[persona].email), url: APP }]);
  await ctx.route((u) => !["localhost", "127.0.0.1"].includes(u.hostname), (route) => route.abort());
  return (ctxs[persona] = ctx);
}
for (const p of new Set(list.map(([, p]) => p))) await ctxFor(p);
let i = 0, failed = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (i < list.length) {
    const [url, persona] = list[i++];
    const page = await (await ctxFor(persona)).newPage();
    try {
      await page.goto(APP + url, { waitUntil: "load", timeout: Number(arg("timeout") ?? 30_000) });
      await page.waitForTimeout(350);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 1) console.log("OVERFLOW", wide, url);
      const name = url.replace(/^\//, "").replace(/[/?&=]/g, "__").slice(0, 150) || "root";
      await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: process.argv.includes("--full") });
    } catch (e) { failed++; console.log("FAIL", url, e.message.split("\n")[0]); }
    await page.close();
  }
}));
await browser.close();
server?.stop();
console.log(`shot ${list.length - failed}/${list.length} -> ${dir}`);
process.exit(0);
