import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { listJobOrganizationIds } from "@/features/jobs/per-org";

/**
 * Stage 5.H.3 — Resource conflict detector (daily 04:00).
 *
 * Scans the upcoming 30 days for task_resource_assignments whose
 * per-day total exceeds the resource pool's daily capacity. Creates
 * a `risk_radar_alerts` row per resource conflict — UNIQUE alert_code
 * makes the cron idempotent.
 */
export async function runDevOsResourceConflictDetector(
  handle: JobRunHandle,
): Promise<JobOutcome> {
  const db = getDb();
  if (!db) {
    return {
      status: "failed",
      summary: "Database is not configured.",
      metrics: { alerts: 0 },
      error: "DB unavailable",
    };
  }

  // SEC-7: risk_radar_alerts.organization_id is NOT NULL, and this insert
  // never set it — every detected conflict failed the whole statement.
  // Alerts now carry the resource pool's org, assignments must belong to
  // the same org, only active orgs are scanned, and the alert code is
  // unique per org (two orgs can share a resource code).
  const orgIds = await listJobOrganizationIds();
  if (orgIds.length === 0) {
    return { status: "success", summary: "No active organizations.", metrics: { inserted: 0 } };
  }
  const orgList = sql.join(orgIds.map((id) => sql`${id}::uuid`), sql`, `);

  const result = await db.execute<{ inserted: string }>(sql`
    WITH conflicts AS (
      SELECT a.resource_id,
             p.organization_id,
             p.resource_code,
             p.display_name,
             SUM(a.allocated_capacity_per_day) AS total_alloc,
             p.total_capacity_per_day AS capacity
        FROM task_resource_assignments a
        JOIN resource_pools p
          ON p.id = a.resource_id
         AND p.organization_id = a.organization_id
       WHERE p.organization_id IN (${orgList})
         AND a.allocation_start <= CURRENT_DATE + INTERVAL '30 days'
         AND a.allocation_end >= CURRENT_DATE
         AND a.status NOT IN ('completed', 'cancelled')
       GROUP BY a.resource_id, p.organization_id, p.resource_code, p.display_name, p.total_capacity_per_day
      HAVING p.total_capacity_per_day IS NOT NULL
         AND SUM(a.allocated_capacity_per_day) > p.total_capacity_per_day
    ),
    inserted AS (
      INSERT INTO risk_radar_alerts (
        organization_id, alert_code, detection_source, detection_method,
        alert_category, severity, title, description,
        detected_pattern, affected_entities, supporting_data,
        recommended_action, status, confidence_level
      )
      SELECT c.organization_id,
             'ALERT-RESCONFLICT-' || c.resource_code || '-' || left(c.organization_id::text, 8),
             'rule_based', 'rule:resource-over-allocation',
             'team_capacity',
             CASE WHEN c.total_alloc / c.capacity >= 1.5 THEN 'high' ELSE 'medium' END,
             'Resource ' || c.display_name || ' over-allocated next 30 days',
             'Resource has ' || c.total_alloc || ' allocated vs capacity ' || c.capacity,
             'resource-over-allocation',
             jsonb_build_object('resourceId', c.resource_id::text, 'resourceCode', c.resource_code),
             jsonb_build_object('totalAllocated', c.total_alloc, 'capacity', c.capacity),
             'Re-level: delay non-critical tasks, reassign to alternate resource, or augment capacity.',
             'open', 'high'
        FROM conflicts c
       ON CONFLICT (alert_code) DO NOTHING
       RETURNING id
    )
    SELECT COUNT(*)::text AS inserted FROM inserted
  `);
  const inserted = Number(
    rowsOf<{ inserted: string }>(result)[0]
      ?.inserted ?? "0",
  );

  await handle.event(
    "info",
    `created ${inserted} resource over-allocation alert(s)`,
    { inserted },
  );

  return {
    status: "success",
    summary: `Created ${inserted} new over-allocation alert(s).`,
    metrics: { inserted },
  };
}
