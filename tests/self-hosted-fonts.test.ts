/** The build must not download fonts from Google (it failed CI on #418 and #419). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const css = readFileSync("src/styles/fonts.css", "utf8");
const layout = readFileSync("src/app/layout.tsx", "utf8");

test("root layout does not use next/font/google", () => {
  assert.doesNotMatch(layout, /next\/font\/google/);
  assert.match(layout, /@\/styles\/fonts\.css/);
});

test("every referenced font file exists and every shipped file is referenced", () => {
  const used = new Set([...css.matchAll(/\/fonts\/([\w-]+\.woff2)/g)].map((m) => m[1]));
  const shipped = readdirSync("public/fonts").filter((f) => f.endsWith(".woff2"));
  assert.deepEqual([...used].sort(), shipped.sort());
  for (const [, name] of layout.matchAll(/"([a-z-]+-(?:normal|italic)-[0-9a-f]{16})"/g)) {
    assert.ok(existsSync(`public/fonts/${name}.woff2`), name);
  }
});

test("app body font keeps its Cyrillic subset", () => {
  assert.match(css, /font-family: "Inter Tight";(?:(?!\}).)*u\+0301,u\+0400-045f/is);
});

test("middleware lets font files through on every host", () => {
  assert.match(readFileSync("src/middleware.ts", "utf8"), /\|fonts\/\|/);
});
