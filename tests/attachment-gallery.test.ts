import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Server pages render the gallery. Without "use client" a handler makes the
// page fail as soon as a task has one photo.
test("the attachment gallery passes no event handler from the server", () => {
  const source = readFileSync("src/components/attachments/attachment-gallery.tsx", "utf8");
  assert.ok(source.startsWith('"use client"') || !/\son[A-Z]\w+=\{/.test(source));
});
