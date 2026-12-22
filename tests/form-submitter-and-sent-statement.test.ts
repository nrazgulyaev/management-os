// A form with a field named "id" shadows form.id, and React then drops the
// clicked submit button's name/value. And an emailed statement must not vanish.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { ANNUAL_STATEMENT_STATUSES } from "../src/features/finance/annual-summary-pure";

test("no form combines a named submit button with a field called id", () => {
  const bad: string[] = [];
  for (const f of readdirSync("src", { recursive: true }) as string[]) {
    if (!f.endsWith(".tsx")) continue;
    const s = readFileSync(path.join("src", f), "utf8");
    for (const [form] of s.matchAll(/<form\b[\s\S]*?<\/form>/g)) {
      const named = /<(?:button|Button)\b(?:[^<>]|=>)*?\sname=/.test(form);
      if (named && /name="id"/.test(form)) bad.push(f);
    }
  }
  assert.deepEqual(bad, []);
});

test("a sent statement stays in the annual summary and the owner portal", () => {
  assert.ok((ANNUAL_STATEMENT_STATUSES as readonly string[]).includes("sent"));
  const portal = readFileSync("src/features/owner-portal/owner-portal-queries.ts", "utf8");
  assert.match(portal, /OWNER_VISIBLE_STATEMENT_STATUSES = \[[^\]]*"sent"/);
});
