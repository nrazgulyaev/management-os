import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("field home only falls back to demo tasks when no DB is configured", () => {
  const src = readFileSync("src/app/(field)/field/page.tsx", "utf8");
  assert.match(src, /const tasks = live \? liveTasks : demoTasks;/);
  assert.doesNotMatch(src, /liveTasks\.length > 0 \? liveTasks : demoTasks/);
});

test("field nav hides the Demo tab outside demo mode", () => {
  const shell = readFileSync("src/components/layout/field-shell.tsx", "utf8");
  assert.match(shell, /item\.href !== "\/field\/tasks\/demo"/);
  const layout = readFileSync("src/app/(field)/field/layout.tsx", "utf8");
  assert.match(layout, /demoMode = ctx\.mode === "demo"/);
  assert.match(layout, /demoMode=\{demoMode\}/);
});
