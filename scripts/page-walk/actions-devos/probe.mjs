// Prints every control of the given pages: node probe.mjs [--as=investor] [--click="text"] /url ...
import { dump, done, open, settle, text } from "./lib.mjs";
const args = process.argv.slice(2);
const as = args.find((a) => a.startsWith("--as="))?.slice(5) ?? "admin";
const click = args.find((a) => a.startsWith("--click="))?.slice(8);
const showText = args.includes("--text");
for (const url of args.filter((a) => !a.startsWith("--"))) {
  const page = await open(url, as);
  if (click) { await page.getByRole("button", { name: click }).first().click(); await settle(page); }
  console.log(`\n=== ${url} -> ${page.url().replace(/^https?:\/\/[^/]+/, "")}`);
  console.log(await dump(page, click ? "[role=dialog]" : "body"));
  if (showText) console.log((await text(page)).slice(0, 2500));
  if (page.errors.length) console.log(page.errors.join("\n"));
  await page.close();
}
await done();
