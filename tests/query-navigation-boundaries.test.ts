import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";

// These apps report the result of a form, and apply filters, by navigating to the same page with a new query string. With a
// loading.tsx above the page that navigation often never commits (Next 15.5),
// so the user sees no message at all. Verified in Chromium and WebKit.
for (const tree of [
  "src/app/(development-app)",
  "src/app/(investor-portal)",
  "src/app/(dashboard)",
  "src/app/(owner)",
  "src/app/(platform-app)",
]) {
  test(`${tree} has no loading.tsx`, () => {
    const found = readdirSync(tree, { recursive: true }).map(String).filter((f) => path.basename(f) === "loading.tsx");
    assert.deepEqual(found, []);
  });
}
