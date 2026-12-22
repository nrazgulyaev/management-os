import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { recomputeCriticalPathForProject } from "../schedule/critical-path-service";
import { listJobOrganizationIds } from "@/features/jobs/per-org";
import { errorText } from "@/lib/errors/user-error-pure";

/**
 * Stage 4.C.2 — Critical path recompute (daily 03:30).
 *
 * For each project that has at least one task, runs the pure CPM helper
 * and updates is_on_critical_path / early_start / late_finish /
 * total_float_days / cp_last_computed_at on every task.
 *
 * Idempotent — derived state recomputed from source-of-truth tables.
 * Refuses to run on projects whose dependency graph has cycles (logs an
 * error event but continues with the next project).
 */
export async function runDevOsCriticalPathRecompute(
  handle: JobRunHandle,
): Promise<JobOutcome> {
  const db = getDb();
  if (!db) {
    return {
      status: "failed",
      summary: "Database is not configured.",
      metrics: { recomputed: 0 },
      error: "DB unavailable",
    };
  }

  // Pull projects that have at least one task (via work_packages).
  // PROD-8 — carry each project's org: the recompute is org-scoped and runs
  // without a session (it used to call requireInternalUser() and fail).
  const result = await db.execute<{ project_id: string; organization_id: string }>(sql`
    SELECT DISTINCT p.id::text AS project_id, p.organization_id::text AS organization_id
      FROM projects p
      JOIN work_packages wp ON wp.project_id = p.id
      JOIN project_tasks t ON t.work_package_id = wp.id
  `);
  // Run now = the caller's org only; cron = every active org (SEC-3b).
  const orgIds = new Set(await listJobOrganizationIds());
  const rows = rowsOf<{ project_id: string; organization_id: string }>(result).filter(
    (r) => orgIds.has(r.organization_id),
  );

  let recomputed = 0;
  let failed = 0;

  for (const row of rows) {
    try {
      await recomputeCriticalPathForProject({
        projectId: row.project_id,
        organizationId: row.organization_id,
      });
      recomputed++;
    } catch (err) {
      failed++;
      await handle.event(
        "error",
        `CPM recompute failed for project ${row.project_id}: ${errorText(err)}`,
        { projectId: row.project_id },
      );
    }
  }

  return {
    status: failed === 0 ? "success" : "partial_success",
    summary: `Recomputed CPM for ${recomputed} project(s)${failed ? `, ${failed} failed` : ""}.`,
    metrics: { recomputed, failed },
  };
}
