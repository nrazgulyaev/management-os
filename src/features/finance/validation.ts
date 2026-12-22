import "server-only";

import { and, lte, gte, inArray, sql, type SQL } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { statementPeriods } from "@/lib/db/schema/finance";

/**
 * Returns the matching closed/locked period for `date` if any. Used by
 * server actions before mutating ledger rows so the UI can refuse early.
 * The DB trigger is the hard line — this is a courtesy guard. Periods belong to a
 * company, so the caller names whose: an org id, or an `orgOf*` subquery (row-owner.ts).
 */
export async function findLockingPeriod(
  db: DB,
  date: string,
  organizationId: string | SQL,
): Promise<{ id: string; label: string; status: string } | null> {
  const [row] = await db
    .select({
      id: statementPeriods.id,
      label: statementPeriods.label,
      status: statementPeriods.status,
    })
    .from(statementPeriods)
    .where(
      and(
        sql`${statementPeriods.organizationId} = ${organizationId}`,
        inArray(statementPeriods.status, ["closed", "locked"]),
        lte(statementPeriods.periodStart, date),
        gte(statementPeriods.periodEnd, date),
      ),
    )
    .limit(1);
  return row ?? null;
}
