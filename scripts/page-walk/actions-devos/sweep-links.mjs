// Every static Development OS / investor / buyer page: follow one link of each
// shape, report 404s and errors, and list disabled buttons that give no reason.
import { readdirSync } from "node:fs";
import { done, open, goto, sql } from "./lib.mjs";
const pages = (root, prefix) => readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith("page.tsx") && !f.includes("[") && !f.includes("login"))
  .map((f) => prefix + "/" + f.replace(/\/?page\.tsx$/, "").split("/").filter((s) => !s.startsWith("(")).join("/")).map((u) => u.replace(/\/$/, ""));
const sets = [
  ["admin", pages("../../../src/app/(development-app)/development-os", "/development-os")],
  ["investor", pages("../../../src/app/(investor-portal)/investor-portal", "/investor-portal")],
  ["buyer", pages("../../../src/app/(buyer-portal)/buyer-portal", "/buyer-portal")],
];
const shape = (h) => h.split(/[?#]/)[0].split("/").map((s) => (/\d|^[0-9a-f-]{20,}$/.test(s) ? ":x" : s)).join("/");
for (const [persona, urls] of sets) {
  const page = await open(urls[0], persona);
  const seen = new Set(urls), links = new Map(), disabled = [];
  for (const u of urls) {
    try {
      await page.goto("http://localhost:3241" + u, { waitUntil: "load", timeout: 30_000 }); await page.waitForTimeout(250);
      const info = await page.evaluate(() => ({
        links: [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")),
        dead: [...document.querySelectorAll("main a[href='#'], main a:not([href])")].map((a) => a.innerText.trim()),
        disabled: [...document.querySelectorAll("main button[disabled]")].filter((b) => !b.title && !b.getAttribute("aria-label") && b.getClientRects().length && !/^(Save|Send|Submit|Create|Apply|Record|Generate|Add|Post|Confirm|Import)/i.test(b.innerText.trim())).map((b) => b.innerText.trim().slice(0, 40)),
        bad: /This page could not be found|Something went wrong|Application error/i.test(document.body.innerText),
      }));
      if (info.bad) console.log("BAD", persona, u);
      if (info.dead.length) console.log("DEADLINK", u, info.dead.join(" | ").slice(0, 120));
      if (info.disabled.length) disabled.push(`${u}: ${[...new Set(info.disabled)].join(", ").slice(0, 140)}`);
      for (const h of info.links) if (h?.startsWith("/") && !h.startsWith("/_") && !seen.has(h.split(/[?#]/)[0])) { const k = shape(h); if (!links.has(k)) links.set(k, [h, u]); }
    } catch (e) { console.log("ERR", u, e.message.split("\n")[0].slice(0, 120)); }
  }
  for (const [h, from] of links.values()) {
    const r = await page.request.get("http://localhost:3241" + h, { timeout: 30_000 }).catch((e) => ({ status: () => e.message.slice(0, 60), text: async () => "" }));
    const body = await r.text();
    if (r.status() >= 400 || /NEXT_HTTP_ERROR_FALLBACK;404/.test(body)) console.log("LINK", r.status(), h, "<-", from);
  }
  console.log(persona, "pages", urls.length, "link shapes", links.size);
  console.log(disabled.join("\n"));
  await page.close();
}
await done();
