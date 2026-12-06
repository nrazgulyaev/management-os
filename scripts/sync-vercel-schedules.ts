/**
 * PLAT-1 — regenerate `vercel.json` → `schedules` from
 * src/features/jobs/schedules.ts (the single source of truth).
 *   npm run schedules:sync
 * The unit test tests/plat-1-scheduler.test.ts fails if they drift.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { SCHEDULES, SCHEDULE_TIMEZONE } from "../src/features/jobs/schedules";

export function buildVercelSchedules() {
  const out: Record<string, { schedule: string; timezone: string; path: string; requestMethod: "GET" }> = {};
  for (const [name, e] of Object.entries(SCHEDULES)) {
    out[name] = { schedule: e.cron, timezone: SCHEDULE_TIMEZONE, path: e.path, requestMethod: "GET" };
  }
  return out;
}

if (process.argv[1]?.endsWith("sync-vercel-schedules.ts")) {
  const file = "vercel.json";
  const cfg = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  delete cfg.crons; // legacy Cron Jobs → Schedules (keeping both would double-run)
  cfg.$schema = "https://openapi.vercel.sh/vercel.json";
  cfg.schedules = buildVercelSchedules();
  const { $schema, ...rest } = cfg;
  writeFileSync(file, JSON.stringify({ $schema, ...rest }, null, 2) + "\n");
  console.log(`vercel.json: ${Object.keys(cfg.schedules as object).length} schedules`);
}
