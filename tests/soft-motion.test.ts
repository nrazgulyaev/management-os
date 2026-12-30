import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pressScale } from "../src/components/motion/soft-press-pure";

test("a small button gives way visibly, a wide card barely moves", () => {
  assert.equal(pressScale(40, 40), 0.93);
  assert.equal(pressScale(160, 44), 0.975);
  assert.equal(pressScale(800, 90), 0.995);
  assert.equal(pressScale(0, 0), 0.93);
});

test("the pace of buttons is the last stylesheet, so no page overrides it", () => {
  const imports = readFileSync("src/app/globals.css", "utf8").match(/@import "[^"]+"/g) ?? [];
  assert.equal(imports.at(-1), '@import "../styles/soft-motion.css"');
});

test("people who ask for less motion get none", () => {
  const css = readFileSync("src/styles/soft-motion.css", "utf8");
  assert.match(css, /prefers-reduced-motion: reduce/);
  for (const f of ["src/components/motion/soft-press.tsx", "src/components/navigation/page-arrival.tsx"]) {
    assert.match(readFileSync(f, "utf8"), /prefers-reduced-motion: reduce/, f);
  }
});
