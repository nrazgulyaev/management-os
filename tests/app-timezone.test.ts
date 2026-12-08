/**
 * Display timezone — every date/time on screen is printed in Bali time
 * (WITA, Asia/Makassar), not in the server's UTC clock or the viewer's
 * browser clock. Guards against new date formatting that forgets it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { APP_TIME_ZONE } from "../src/lib/timezone";
import { formatDate } from "../src/lib/utils";

test("the display timezone is Bali (WITA)", () => {
  assert.equal(APP_TIME_ZONE, "Asia/Makassar");
});

test("formatDate prints the Bali calendar day, not the UTC one", () => {
  // 20:00 UTC on 8 Dec is 04:00 on 9 Dec in Bali.
  assert.equal(formatDate("2026-12-08T20:00:00Z"), "9 Dec 2026");
  // Date-only values (UTC midnight) keep their day.
  assert.equal(formatDate("2026-12-08"), "8 Dec 2026");
});

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Text of the call starting at `open` (index of "("), up to its matching ")". */
function callText(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "(") depth++;
    else if (src[i] === ")" && --depth === 0) return src.slice(open, i + 1);
  }
  return src.slice(open);
}

test("date formatting in src always passes a timeZone", () => {
  const offenders: string[] = [];
  const re = /\.toLocale(?:Date|Time)String\(|new Intl\.DateTimeFormat\(/g;
  for (const file of walk("src")) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(re)) {
      const open = m.index! + m[0].length - 1;
      if (!callText(src, open).includes("timeZone")) {
        const line = src.slice(0, m.index).split("\n").length;
        offenders.push(`${file}:${line}`);
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `Pass { timeZone: APP_TIME_ZONE } (from "@/lib/timezone") to:\n${offenders.join("\n")}`,
  );
});
