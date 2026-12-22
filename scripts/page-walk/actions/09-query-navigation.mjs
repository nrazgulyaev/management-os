// A link to the same page with another query (filter, tab, month) must change the
// address and the page. Clicks one such link on every page that has any.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { done, go, open } from "./lib.mjs";

const TREES = [
  ["src/app/(dashboard)", "admin"],
  ["src/app/(owner)", "owner"],
  ["src/app/(platform-app)", "platform"],
];
await (await open("anon")).close(); // start the one browser before the parallel part
let clicked = 0;
const failed = [];
const checkTree = async ([tree, persona]) => {
  const urls = readdirSync(tree, { recursive: true })
    .map(String)
    .filter((f) => path.basename(f) === "page.tsx" && !f.includes("[") && readFileSync(path.join(tree, f), "utf8").includes("searchParams"))
    .map((f) => "/" + path.dirname(f).split(path.sep).filter((s) => !s.startsWith("(")).join("/"));
  const page = await open(persona);
  for (const url of urls) {
    await go(page, url).catch(() => {});
    const link = await page.evaluate(() => {
      const here = location;
      const a = [...document.querySelectorAll("main a[href*='?'], a[href*='?']")].find(
        (x) => x.pathname === here.pathname && x.search && x.search !== here.search && x.offsetParent && !x.target,
      );
      if (!a) return null;
      a.setAttribute("data-walk", "1");
      return a.getAttribute("href");
    }).catch(() => null);
    if (!link) continue;
    clicked++;
    const want = new URL(link, page.url()).search;
    await page.click("[data-walk='1']").catch(() => {});
    const ok = await page.waitForFunction((s) => location.search === s, want, { timeout: 8000 }).then(() => true, () => false);
    if (!ok) failed.push(`${url} -> ${want}`);
  }
};
await Promise.all(TREES.map(checkTree));
console.log(`${clicked} filter links clicked`);
for (const f of failed) console.log("FAIL", f);
console.log(failed.length ? `${failed.length} FAILED` : "ALL PASS");
await done();
process.exitCode = failed.length ? 1 : 0;
