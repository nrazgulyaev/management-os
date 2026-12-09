/**
 * Job runs never stay 'running' forever: the closing write is retried, event
 * logging can't block it, and each new run closes earlier runs of the same
 * job that are older than 30 minutes (process died / write lost).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync("src/features/jobs/runner.ts", "utf8");

test("new runs sweep abandoned runs of the same job first", () => {
  const start = src.slice(src.indexOf("export async function startJobRun("), src.indexOf("export interface FinishOptions"));
  assert.ok(start.indexOf("sweepAbandonedRuns(jobKey") < start.indexOf(".insert(jobRuns)"));
  const sweep = src.slice(src.indexOf("export async function sweepAbandonedRuns("));
  assert.match(sweep, /eq\(jobRuns\.jobKey, jobKey\)/);
  assert.match(sweep, /eq\(jobRuns\.status, "running"\)/);
  assert.match(sweep, /lt\(jobRuns\.startedAt, cutoff\)/);
  assert.match(src, /ABANDONED_RUN_AFTER_MS = 30 \* 60 \* 1000/);
});

test("the closing write is retried and audit/event writes are best-effort", () => {
  const finish = src.slice(src.indexOf("export async function finishJobRun("), src.indexOf("export const ABANDONED_RUN_AFTER_MS"));
  assert.match(finish, /withRetries\(/);
  assert.match(finish, /try \{\s*await recordAuditEvent/);
  const wrap = src.slice(src.indexOf("export async function withJobRun("));
  assert.doesNotMatch(wrap.slice(0, wrap.indexOf("\n}\n")), /await handle\.event\(/);
});
