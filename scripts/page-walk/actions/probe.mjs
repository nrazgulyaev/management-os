// Lists the forms, buttons and links of pages:  node probe.mjs <persona> <url>...
import { done, fx, main, open, rolePersona } from "./lib.mjs";

const [persona, ...urls] = process.argv.slice(2);
if (persona !== "anon" && !fx.personas[persona]) await rolePersona(persona);
for (const url of urls) {
  const page = await open(persona, url);
  const info = await page.evaluate(() => {
    const root = document.querySelector("main") ?? document.body;
    const forms = [...root.querySelectorAll("form")].map((f) =>
      [...f.querySelectorAll("input,select,textarea,button")]
        .filter((e) => e.type !== "hidden" || e.name)
        .map((e) => (e.tagName === "BUTTON" ? `[${e.innerText.trim()}${e.disabled ? " DISABLED" : ""}]` : `${e.name}:${e.type}${e.required ? "*" : ""}`))
        .join(" "),
    );
    const buttons = [...root.querySelectorAll("button,[role=button]")].filter((b) => !b.closest("form")).map((b) => `[${b.innerText.trim() || b.ariaLabel || "?"}${b.disabled ? " DISABLED:" + (b.title || "no-title") : ""}]`);
    const links = [...new Set([...root.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")))];
    return { forms, buttons: buttons.join(" "), links: links.slice(0, 30).join(" ") };
  });
  console.log("=== " + url, page.url().replace(/^http:\/\/[^/]+/, ""), "\n forms:", info.forms.join("\n        "), "\n buttons:", info.buttons.slice(0, 1200), "\n links:", info.links.slice(0, 900));
  if (process.env.TEXT) console.log((await main(page)).slice(0, Number(process.env.TEXT)));
  if (page.errors.length) console.log(" errors:", page.errors.slice(0, 5));
  await page.close();
}
await done();
