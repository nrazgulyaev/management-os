/**
 * PLAT-1 — scheduling layer.
 *
 * Root cause of "no job has run since 2026-06-11": acquireJobLock caught the
 * job_locks unique-violation by sniffing err.message for "unique", but
 * drizzle ≥ 0.44 wraps driver errors as `Failed query: …` with the postgres
 * error in `.cause` → every run after a job's first one threw (prod logs:
 * all 3 Vercel crons 500 daily with exactly that insert). Same class fixed at
 * ~25 other unique-violation checks via src/lib/db/errors.ts.
 *
 * Second half: only 3 of 110 cron routes were ever scheduled. vercel.json
 * now carries Vercel Schedules generated from src/features/jobs/schedules.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { dbErrorText, isUniqueViolation, pgErrorCode } from "../src/lib/db/errors";
import { SCHEDULES, SCHEDULE_EXCLUDED, SCHEDULE_TIMEZONE } from "../src/features/jobs/schedules";
import { buildVercelSchedules } from "../scripts/sync-vercel-schedules";

const read = (p: string) => readFileSync(p, "utf8");

function pgError(code: string, message: string, constraint?: string) {
  return Object.assign(new Error(message), { code, constraint_name: constraint });
}

test("errors: a drizzle-wrapped 23505 is recognised (the June regression)", () => {
  const cause = pgError("23505", 'duplicate key value violates unique constraint "job_locks_job_key_key"', "job_locks_job_key_key");
  const wrapped = new DrizzleQueryError('insert into "job_locks" …', ["warm_routes"], cause);
  // The old check:
  assert.equal(wrapped.message.toLowerCase().includes("unique"), false);
  assert.equal((wrapped as unknown as { code?: string }).code, undefined);
  // The new one:
  assert.equal(isUniqueViolation(wrapped), true);
  assert.equal(isUniqueViolation(wrapped, "job_locks_job_key_key"), true);
  assert.equal(isUniqueViolation(wrapped, "other_key"), false);
  assert.equal(pgErrorCode(wrapped), "23505");
  assert.match(dbErrorText(wrapped), /^duplicate key value violates unique constraint "job_locks_job_key_key" \(SQLSTATE 23505\)$/);
  assert.doesNotMatch(dbErrorText(wrapped), /Failed query|params/);
});

test("errors: other SQLSTATEs and plain errors are not unique violations", () => {
  const fk = new DrizzleQueryError("insert …", [], pgError("23503", "violates foreign key constraint"));
  assert.equal(isUniqueViolation(fk), false);
  assert.match(dbErrorText(fk), /\(SQLSTATE 23503\)$/);
  assert.equal(isUniqueViolation(new Error("boom")), false);
  assert.equal(dbErrorText(new Error("boom")), "boom");
  assert.equal(isUniqueViolation(pgError("23505", "duplicate key value")), true);
});

test("locks: insert uses ON CONFLICT, no message sniffing; takeover is conditional", () => {
  const s = read("src/features/jobs/locks.ts");
  assert.match(s, /\.onConflictDoNothing\(\{ target: jobLocks\.jobKey \}\)/);
  assert.doesNotMatch(s, /includes\("unique"\)/);
  assert.match(s, /eq\(jobLocks\.status, existing\.status\)/);
  assert.match(s, /date_trunc\('milliseconds', \$\{jobLocks\.lockedAt\}\)/);
});

test("no unique-violation check sniffs the wrapper message any more", () => {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(e.name) && p !== "src/lib/db/errors.ts") {
        const s = read(p);
        if (/msg\.includes\("unique"\)|\.message\)?\.includes\("23505"\)|\/unique\|duplicate\/i\.test\(err\.message\)|msg\.includes\("duplicate key"\)/.test(s)) offenders.push(p);
      }
    }
  };
  walk("src");
  assert.deepEqual(offenders, []);
});

test("schedule: vercel.json is generated from schedules.ts, legacy crons removed", () => {
  const cfg = JSON.parse(read("vercel.json"));
  assert.equal(cfg.crons, undefined, "legacy crons + schedules would double-run");
  assert.deepEqual(cfg.schedules, buildVercelSchedules(), "run `npm run schedules:sync`");
  assert.equal(SCHEDULE_TIMEZONE, "Asia/Makassar");
});

test("schedule: every cron route is scheduled or deliberately excluded, and vice versa", () => {
  const routes = readdirSync("src/app/api/cron", { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(`src/app/api/cron/${d.name}/route.ts`))
    .map((d) => d.name)
    .sort();
  const scheduled = Object.values(SCHEDULES).map((e) => e.path.replace("/api/cron/", ""));
  const excluded = Object.keys(SCHEDULE_EXCLUDED);
  assert.deepEqual([...scheduled, ...excluded].sort(), routes);
  assert.equal(new Set(scheduled).size, scheduled.length, "a route scheduled twice");
  for (const name of Object.keys(SCHEDULES)) {
    assert.equal(SCHEDULES[name]!.path, `/api/cron/${name}`, "schedule name = route name (keep names stable)");
  }
});

test("schedule: every scheduled route answers GET and verifies CRON_SECRET", () => {
  for (const { path } of Object.values(SCHEDULES)) {
    const s = read(`src/app${path}/route.ts`);
    assert.match(s, /export (async )?function GET/, `${path}: no GET`);
    assert.match(s, /handleCronJobRequest|handleCronRunAllRequest|verifyCronAuth/, `${path}: no CRON_SECRET check`);
  }
});

test("schedule: cron expressions are valid five-field Vercel crons", () => {
  const field = /^(\*|\d+(-\d+)?(,\d+(-\d+)?)*)(\/\d+)?$/;
  const ranges: Array<[number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
  for (const [name, { cron }] of Object.entries(SCHEDULES)) {
    const parts = cron.split(" ");
    assert.equal(parts.length, 5, `${name}: ${cron}`);
    parts.forEach((p, i) => {
      assert.match(p, field, `${name}: field ${i} "${p}"`);
      for (const n of p.replace(/\/\d+$/, "").split(/[,-]/).filter((x) => x !== "*")) {
        const v = Number(n);
        assert.ok(v >= ranges[i]![0] && v <= ranges[i]![1], `${name}: ${p} out of range`);
      }
    });
    assert.ok(parts[2] === "*" || parts[4] === "*", `${name}: both day-of-month and day-of-week set`);
  }
});

test("schedule: the founder-approved money / messaging / AI / subscription jobs are on", () => {
  for (const name of [
    "dev-os-milestone-invoice", "dev-os-late-fee-accrual", "dev-os-pricing-apply",
    "guest-journey", "guest-review-requests", "dev-os-buyer-progress-reminder",
    "dev-os-photo-analyst", "ai-operations-summary",
    "trial-status", "subscription-attempt-renewal",
  ]) {
    assert.ok(SCHEDULES[name], name);
  }
});
