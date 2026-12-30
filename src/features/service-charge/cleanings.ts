import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { rowsOf, type DB } from "@/lib/db/client";
import { APP_TIME_ZONE } from "@/lib/timezone";

/**
 * Days on which a villa was cleaned, one row a day (villa_id, day). A cleaning is a finished
 * turnover or a finished housekeeping task; both on one day are one cleaning. The bills and
 * the rental pools count from here, so they never disagree.
 */
export const cleaningDays = (villas: SQL, from: string, to: string): SQL => sql`(
  SELECT t.villa_id, t.turnover_date::date AS day FROM turnovers t
   WHERE t.villa_id IN ${villas} AND t.status = 'done' AND t.turnover_date BETWEEN ${from}::date AND ${to}::date
  UNION
  SELECT t.villa_id, coalesce(t.scheduled_for, (t.completed_at AT TIME ZONE ${APP_TIME_ZONE})::date) FROM operation_tasks t
   WHERE t.villa_id IN ${villas} AND t.category = 'housekeeping' AND t.status IN ('completed', 'approved')
     AND coalesce(t.scheduled_for, (t.completed_at AT TIME ZONE ${APP_TIME_ZONE})::date) BETWEEN ${from}::date AND ${to}::date)`;

/** Extras that an issued bill of the month already charged to a villa. Its pool must not charge them again. */
export async function billedExtras(db: DB, organizationId: string, month: string): Promise<Map<string, { cleanings: number; laundry: boolean }>> {
  const rows = rowsOf<{ villa_id: string; cleanings: number; laundry: boolean }>(
    await db.execute(sql`
      SELECT b.villa_id::text AS villa_id,
             CASE WHEN bool_or(l.category = 'cleaning') THEN greatest(b.cleanings_done - b.cleanings_included, 0) ELSE 0 END AS cleanings,
             bool_or(l.category = 'laundry') AS laundry
        FROM service_charge_bills b
        JOIN service_charge_runs r ON r.id = b.run_id AND r.cancelled_at IS NULL AND r.month = ${`${month}-01`}::date
        JOIN service_charge_bill_lines l ON l.bill_id = b.id AND l.section = 'extra'
       WHERE b.organization_id = ${organizationId}::uuid
       GROUP BY b.id`),
  );
  return new Map(rows.map((r) => [r.villa_id, { cleanings: Number(r.cleanings), laundry: r.laundry }]));
}
