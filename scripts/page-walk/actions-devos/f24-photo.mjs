import { writeFileSync } from "node:fs";
import { done, open, report, rows, notice, sql, text, markLog, newLog } from "./lib.mjs";
const R = process.argv[2];
const png = "/private/tmp/claude-501/s/081154233123/scratchpad/w13d.png";
writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
for (const url of [`/development-os/site-reports/${R}`, "/development-os/punch-list", "/development-os/site-reports"]) {
  const s = await open(url);
  console.log(url, "file inputs", await s.locator("main input[type=file]").count());
  if (url.endsWith(R)) {
    markLog(); await s.locator("main input[type=file]").first().setInputFiles(png); await s.waitForTimeout(1500);
    const b = s.getByRole("button", { name: /upload|attach|add photo/i }).first();
    if (await b.count() && !(await b.isDisabled())) await b.click();
    await s.waitForTimeout(3000);
    const t = (await text(s)).replace(/\s+/g, " ");
    report("site report photo upload (storage not configured locally)", !/went wrong|Application error/i.test(t), `${t.match(/.{0,80}(storage|upload|configured|could not|failed).{0,100}/gi)?.slice(0, 3)} ${await notice(s)} ${newLog()}`);
  }
  console.log([...new Set(s.errors.filter((e) => /418/.test(e)))].length ? "hydration error here" : "");
}
const s = await open("/development-os/invoices"); console.log("invoices", s.errors.filter((e) => /418/.test(e)).length);
const v = await open("/development-os/inventory/valuation"); console.log("valuation", v.errors.filter((e) => /418/.test(e)).length);
await done();
