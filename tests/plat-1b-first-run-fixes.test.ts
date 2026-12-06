/**
 * PLAT-1b — fixes from the first hour of scheduled runs in production
 * (2026-12-06, read-only job_runs + vercel logs):
 *  - deliver_pending_notifications: every raw `sql` with a JS Date param threw
 *    (drizzle's postgres-js driver installs pass-through date serializers);
 *  - construction supervisor: 10/10 reports failed parsing ```json-fenced
 *    model output, and failed items were re-run (re-paid) every tick;
 *  - document extraction: 4 documents with no file retried every 30 min;
 *  - job errors logged drizzle's "Failed query: …" wrapper, not the cause;
 *  - 7 more AI-run writers missed the org stamp (SEC-7 follow-up).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseModelJson } from "../src/lib/ai/parse-model-json";

const read = (p: string) => readFileSync(p, "utf8");

test("parseModelJson: bare, fenced, prose-wrapped, arrays; throws when nothing parses", () => {
  assert.deepEqual(parseModelJson('{"a":1}'), { a: 1 });
  assert.deepEqual(parseModelJson('```json\n{\n  "a": 1\n}\n```'), { a: 1 });
  assert.deepEqual(parseModelJson('```\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(parseModelJson('Here is the analysis:\n{"a":3}\nHope this helps.'), { a: 3 });
  assert.deepEqual(parseModelJson("```json\n[1,2]\n```"), [1, 2]);
  assert.throws(() => parseModelJson("no json here"), SyntaxError);
});

test("every AI provider-response parser goes through parseModelJson", () => {
  for (const f of [
    "photo-analyst", "distribution-preview", "document-understanding",
    "construction-supervisor", "whatsapp-intent-classifier", "translator",
  ]) {
    const s = read(`src/lib/development/ai/${f}.ts`);
    assert.doesNotMatch(s, /JSON\.parse\(providerResp\.content\)/, f);
    assert.match(s, /parseModelJson\(/, f);
  }
});

test("db client serializes JS Dates for raw sql params", async () => {
  const s = read("src/lib/db/client.ts");
  assert.match(s, /allowDateParamsInRawSql\(global\.__arconique_pg__\)/);
  const { allowDateParamsInRawSql } = await import("../src/lib/db/date-serializers");
  const client = { options: { serializers: {} as Record<string, (v: unknown) => unknown> } };
  allowDateParamsInRawSql(client);
  const d = new Date("2026-12-06T03:30:37.000Z");
  assert.equal(client.options.serializers["1184"]!(d), "2026-12-06T03:30:37.000Z");
  assert.equal(client.options.serializers["1184"]!("2026-12-06"), "2026-12-06");
});

test("job failure messages carry the underlying DB cause", () => {
  for (const f of ["src/features/jobs/runner.ts", "src/features/jobs/cron-handler.ts", "src/features/jobs/actions.ts"]) {
    const s = read(f);
    assert.match(s, /const message = dbErrorText\(e\)/, f);
    assert.doesNotMatch(s, /const message = e instanceof Error \? e\.message/, f);
  }
});

test("AI finders back off 24 h after a failed attempt; unreadable documents are skipped", () => {
  const doc = read("src/lib/development/ai/document-understanding.ts");
  assert.match(doc, /isNotNull\(documents\.storageBucket\)/);
  assert.match(doc, /isNotNull\(documents\.storagePath\)/);
  for (const [f, prefix] of [
    ["document-understanding", "document="],
    ["construction-supervisor", "report="],
    ["photo-analyst", "photo="],
  ] as const) {
    const s = read(`src/lib/development/ai/${f}.ts`);
    assert.match(s, /r\.status = 'failed'\s+AND r\.created_at > now\(\) - interval '24 hours'/, f);
    assert.ok(s.includes(`LIKE '${prefix}' ||`), f);
  }
});
