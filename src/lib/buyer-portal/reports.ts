import "server-only";

import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { buyerUnitAssignments, buyerProgressReports } from "@/lib/db/schema/buyers";
import { villas } from "@/lib/db/schema/projects";

/**
 * Buyer-portal progress-report scoping.
 *
 * The DB connection runs NO row-level security (src/lib/db/client.ts is a plain
 * postgres-js client — `current_buyer_id` is never set), so every buyer read
 * MUST filter explicitly. A buyer may see published progress reports only for
 * projects where they own at least one assigned unit. Centralised here so the
 * list / detail / dashboard surfaces cannot drift apart.
 */

/**
 * The buyer's own units and their projects. A report about a single unit is
 * shown only to the buyer of that unit; a report without a unit is for everyone
 * in the project (the same rule as the RLS policy on the table).
 */
async function getBuyerScope(buyerId: string) {
  const db = getDb();
  if (!db) return null;
  const rows = await db
    .select({ unitId: buyerUnitAssignments.unitId, projectId: villas.projectId })
    .from(buyerUnitAssignments)
    .innerJoin(villas, eq(villas.id, buyerUnitAssignments.unitId))
    .where(eq(buyerUnitAssignments.buyerId, buyerId));
  if (rows.length === 0) return null;
  return and(
    inArray(buyerProgressReports.projectId, [...new Set(rows.map((r) => r.projectId))]),
    or(isNull(buyerProgressReports.unitId), inArray(buyerProgressReports.unitId, rows.map((r) => r.unitId))),
  );
}

/** Published reports for the buyer's projects only (newest first). */
export async function listBuyerProgressReports(buyerId: string, limit?: number) {
  const db = getDb();
  if (!db) return [];
  const scope = await getBuyerScope(buyerId);
  if (!scope) return [];
  const q = db
    .select()
    .from(buyerProgressReports)
    .where(
      and(
        eq(buyerProgressReports.status, "published"),
        scope,
      ),
    )
    .orderBy(desc(buyerProgressReports.reportingPeriodEnd));
  return limit ? q.limit(limit) : q;
}

/**
 * A single published report, but ONLY if its project is one the buyer owns a
 * unit in. Returns null otherwise (the caller should notFound()) — closes the
 * IDOR where any buyer could read any report by guessing its id.
 */
export async function getBuyerProgressReport(buyerId: string, reportId: string) {
  const db = getDb();
  if (!db) return null;
  const scope = await getBuyerScope(buyerId);
  if (!scope) return null;
  const rows = await db
    .select()
    .from(buyerProgressReports)
    .where(
      and(
        eq(buyerProgressReports.id, reportId),
        eq(buyerProgressReports.status, "published"),
        scope,
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}
