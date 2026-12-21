import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getTurnoverPolicy } from "./turnover-policy";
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
  const rows = rowsOf<{
    turnover_id: string | null;
    villa_id: string;
    villa_code: string;
    turnover_date: string;
    status: string | null;
    started_at: string | null;
    same_day: boolean;
  }>(
    await db.execute(sql`
      SELECT t.id::text AS turnover_id, v.id::text AS villa_id, v.unit_code AS villa_code,
             ${today}::text AS turnover_date, t.status, t.started_at::text AS started_at,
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
      SELECT t.id::text, v.id::text, v.unit_code, t.turnover_date::text, t.status, t.started_at::text, false
        FROM turnovers t
        JOIN villas v ON v.id = t.villa_id
        JOIN projects p ON p.id = v.project_id AND p.organization_id = ${organizationId}::uuid
       WHERE t.turnover_date < ${today}::date
         AND t.turnover_date >= (${today}::date - 3)
         AND t.status <> 'done'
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
  }));
  return evaluateAll(inputs, policy, now);
}
