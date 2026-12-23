import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getTurnoverPolicy } from "./turnover-policy";
import { inspectBufferMinutes } from "./inspection-pure";
import {
  evaluateAll,
  localDate,
  type TurnoverSlaFlag,
  type TurnoverSlaInput,
  type TurnoverSlaStatus,
} from "./turnover-sla-pure";

/**
 * Turnover SLA read. Org-scoped (booking.organization_id AND villa->project
 * organization). Reads checkouts of today (derived from bookings, so no board
 * visit is needed first) plus unfinished turnover rows of the last 3 days.
 * Pure read: never writes turnover rows.
 */
export async function collectTurnoverSlaFlags(
  organizationId: string,
  now: Date = new Date(),
): Promise<TurnoverSlaFlag[]> {
  const db = getDb();
  if (!db) return [];
  const policy = await getTurnoverPolicy(organizationId);
  const today = localDate(now);
  // A cleaning finished as a task counts, even if nobody moved the board card.
  const cleanedByTask = (day: SQL) => sql`(
        EXISTS (SELECT 1 FROM operation_tasks d WHERE d.villa_id = v.id AND d.organization_id = ${organizationId}::uuid
                 AND d.category = 'housekeeping' AND d.status IN ('completed', 'approved') AND d.scheduled_for = ${day})
        AND NOT EXISTS (SELECT 1 FROM operation_tasks o WHERE o.villa_id = v.id AND o.organization_id = ${organizationId}::uuid
                 AND o.category = 'housekeeping' AND o.status NOT IN ('completed', 'approved', 'cancelled') AND o.scheduled_for = ${day}))`;
  const rows = rowsOf<{
    turnover_id: string | null;
    villa_id: string;
    villa_code: string;
    turnover_date: string;
    status: string | null;
    started_at: string | null;
    inspected_at: string | null;
    inspection_result: string | null;
    same_day: boolean;
  }>(
    await db.execute(sql`
      SELECT t.id::text AS turnover_id, v.id::text AS villa_id, v.unit_code AS villa_code,
             ${today}::text AS turnover_date,
             CASE WHEN coalesce(t.status, 'todo') IN ('todo', 'in-progress') AND ${cleanedByTask(sql`${today}::date`)} THEN 'done' ELSE t.status END AS status, t.started_at::text AS started_at,
             t.inspected_at::text AS inspected_at, t.inspection_result,
             EXISTS (SELECT 1 FROM bookings nb
                      WHERE nb.villa_id = v.id AND nb.organization_id = ${organizationId}::uuid
                        AND nb.check_in = ${today}::date
                        AND nb.status IN ('confirmed', 'checked_in')) AS same_day
        FROM villas v
        JOIN projects p ON p.id = v.project_id AND p.organization_id = ${organizationId}::uuid
        LEFT JOIN turnovers t ON t.villa_id = v.id AND t.turnover_date = ${today}::date
       WHERE EXISTS (SELECT 1 FROM bookings ob
                      WHERE ob.villa_id = v.id AND ob.organization_id = ${organizationId}::uuid
                        AND ob.check_out = ${today}::date
                        AND ob.status IN ('confirmed', 'checked_in', 'checked_out'))
      UNION ALL
      SELECT t.id::text, v.id::text, v.unit_code, t.turnover_date::text, t.status, t.started_at::text, t.inspected_at::text, t.inspection_result, false
        FROM turnovers t
        JOIN villas v ON v.id = t.villa_id
        JOIN projects p ON p.id = v.project_id AND p.organization_id = ${organizationId}::uuid
       WHERE t.turnover_date < ${today}::date
         AND t.turnover_date >= (${today}::date - 3)
         AND t.status <> 'done'
         AND NOT (t.status IN ('todo', 'in-progress') AND ${cleanedByTask(sql`t.turnover_date`)})
       LIMIT 500`),
  );
  const inputs: TurnoverSlaInput[] = rows.map((r) => ({
    turnoverId: r.turnover_id ?? `${r.villa_id}:${r.turnover_date}`,
    villaId: r.villa_id,
    villaCode: r.villa_code,
    turnoverDate: r.turnover_date,
    status: (["todo", "in-progress", "inspection", "done"].includes(r.status ?? "")
      ? r.status
      : "todo") as TurnoverSlaStatus,
    startedAt: r.started_at ? new Date(r.started_at) : null,
    sameDayArrival: r.same_day,
    inspectedAt: r.inspected_at ? new Date(r.inspected_at) : null,
    inspectionResult: r.inspection_result === "failed" || r.inspection_result === "passed" ? r.inspection_result : null,
  }));
  // Measured inspection duration (median of the org's last completed inspections)
  // replaces the 60-min constant once there are enough samples.
  const dur = rowsOf<{ m: string }>(
    await db.execute(sql`
      SELECT (EXTRACT(EPOCH FROM (completed_at - started_at)) / 60)::text AS m
        FROM inspections
       WHERE organization_id = ${organizationId}::uuid AND status = 'completed'
         AND completed_at IS NOT NULL AND turnover_id IS NOT NULL
       ORDER BY completed_at DESC LIMIT 30`),
  ).map((r) => Number(r.m));
  return evaluateAll(inputs, policy, now, inspectBufferMinutes(dur));
}
