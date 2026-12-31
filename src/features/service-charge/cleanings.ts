import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { rowsOf, type DB } from "@/lib/db/client";
import { APP_TIME_ZONE } from "@/lib/timezone";
import type { OwnStay } from "@/features/villa-pools/pure";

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

const inside = (villaIds: string[]) => sql`(${sql.join(villaIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
type Runs = Pick<DB, "execute">;

/** Finished cleanings by villa and day. */
export async function cleaningsOf(db: Runs, villaIds: string[], from: string, to: string): Promise<{ villaId: string; day: string }[]> {
  if (villaIds.length === 0) return [];
  return rowsOf<{ villaId: string; day: string }>(await db.execute(sql`SELECT d.villa_id::text AS "villaId", d.day::text AS day FROM ${cleaningDays(inside(villaIds), from, to)} d`));
}

/** Stays of owners in their own villas that touch these days. */
export async function ownStays(db: Runs, organizationId: string, villaIds: string[], from: string, to: string): Promise<OwnStay[]> {
  if (villaIds.length === 0) return [];
  return rowsOf<OwnStay>(
    await db.execute(sql`
      SELECT s.villa_id::text AS "villaId", s.requested_start::text AS "from", s.requested_end::text AS "to" FROM owner_stay_requests s
       WHERE s.organization_id = ${organizationId}::uuid AND s.villa_id IN ${inside(villaIds)} AND s.status IN ('approved', 'completed')
         AND s.requested_start <= ${to}::date AND s.requested_end >= ${from}::date
      UNION
      -- Nights our team closed on the calendar for the owner, without a request.
      SELECT b.villa_id::text, (b.starts_at AT TIME ZONE ${APP_TIME_ZONE})::date::text, (b.ends_at AT TIME ZONE ${APP_TIME_ZONE})::date::text FROM villa_calendar_blocks b
       WHERE b.organization_id = ${organizationId}::uuid AND b.villa_id IN ${inside(villaIds)} AND b.block_type = 'owner_stay' AND b.status IN ('active', 'completed')
         AND (b.starts_at AT TIME ZONE ${APP_TIME_ZONE})::date <= ${to}::date AND (b.ends_at AT TIME ZONE ${APP_TIME_ZONE})::date >= ${from}::date`),
  );
}

/** Extras that an issued bill of the month already charged to a villa. Its pool must not charge them again. */
export async function billedExtras(db: DB, organizationId: string, month: string): Promise<Map<string, { cleanings: number; laundryMinor: bigint }>> {
  const rows = rowsOf<{ villa_id: string; cleanings: string; laundry: string }>(
    await db.execute(sql`
      SELECT b.villa_id::text AS villa_id,
             -- The number stands in the words of the line: "11 done, 9 included, 2 × Rp 150,000".
             coalesce(sum(substring(l.detail from '(\\d+) ×')::int) FILTER (WHERE l.category = 'cleaning'), 0)::text AS cleanings,
             coalesce(sum(l.amount_minor) FILTER (WHERE l.category = 'laundry'), 0)::text AS laundry
        FROM service_charge_bills b
        JOIN service_charge_runs r ON r.id = b.run_id AND r.cancelled_at IS NULL AND r.month = ${`${month}-01`}::date
        JOIN service_charge_bill_lines l ON l.bill_id = b.id AND l.section = 'extra'
       WHERE b.organization_id = ${organizationId}::uuid
       GROUP BY b.id`),
  );
  return new Map(rows.map((r) => [r.villa_id, { cleanings: Number(r.cleanings), laundryMinor: BigInt(r.laundry) }]));
}
