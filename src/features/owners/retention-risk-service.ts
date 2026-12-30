import "server-only";

/**
 * Owner retention-risk service — gathers the real signals and runs the pure
 * computeRetentionRisk engine (both shipped orphaned: the engine + RiskPill
 * existed but nothing ever computed a score). Renders on the owner detail.
 *
 * Signals computed from live data:
 *  - payoutDriftPct      latest month (all villas) vs the average of three before
 *  - statementRevisions  disputed/superseded statements in the last 3 months
 *  - hasUnreadAnomaly    unresolved statement_anomalies on this owner (the
 *                        detector shipped in the anomaly-detector PR)
 *  - openMaintenance     tickets on the owner's villas open > 14 days
 *  - occupancyYoyPct     latest occupancy vs the same villa and month a year ago
 *
 * Conservative defaults (documented): daysSincePortalSignIn = 0 (no sign-in
 * log wired yet) so portal-disengagement never false-flags; occupancyYoyPct
 * = 0 when there is no statement for that month.
 */

import { and, inArray, isNull, lt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { statementAnomalies } from "@/lib/db/schema/statement-anomalies";
import { maintenanceTickets } from "@/lib/db/schema/operations";
import { listOwnerStatements } from "@/features/finance/services";
import {
  computeRetentionRisk,
  monthlyDriftPct,
  type RetentionRiskResult,
} from "./retention-risk";

export async function getOwnerRetentionRisk(
  ownerId: string,
  villaIds: string[],
  // Callers that already hold this owner's statements (e.g. the owners CRM
  // list) can pass them to avoid a duplicate fetch — this is the hot path's
  // biggest N+1 saver. Omit on the detail page to fetch fresh.
  opts?: { statements?: Awaited<ReturnType<typeof listOwnerStatements>> },
): Promise<RetentionRiskResult | null> {
  const db = getDb();
  if (!db) return null;

  // Statements, newest period first.
  const statements = opts?.statements ?? (await listOwnerStatements({ ownerId }));
  if (statements.length === 0) {
    return { level: "ok", signals: [] };
  }

  const valid = statements.filter((s) => s.status !== "voided" && s.currency === statements[0]!.currency);
  // 1. Payout drift — latest month vs the average of three before.
  const payoutDriftPct = monthlyDriftPct(valid);

  // 2. Occupancy YoY — same villa, same month a year ago.
  let occupancyYoyPct = 0;
  const latest = valid[0];
  const latestOcc = latest?.occupancyRate ?? null;
  const yearAgo = latest && `${Number(latest.periodStart.slice(0, 4)) - 1}${latest.periodStart.slice(4)}`;
  const yearAgoOcc = valid.find((s) => s.villaId === latest?.villaId && s.periodStart === yearAgo)?.occupancyRate ?? null;
  if (latestOcc != null && yearAgoOcc != null && yearAgoOcc > 0) {
    occupancyYoyPct = Math.round(((latestOcc - yearAgoOcc) / yearAgoOcc) * 100);
  }

  // 4. Statement revisions — disputed/superseded in the last 3 months.
  const cutoff3mo = new Date();
  cutoff3mo.setMonth(cutoff3mo.getMonth() - 3);
  const cutoff3moIso = cutoff3mo.toISOString().slice(0, 10);
  const statementRevisions3mo = statements.filter(
    (s) =>
      s.periodStart >= cutoff3moIso &&
      (s.ownerState === "disputed" || s.ownerState === "superseded"),
  ).length;

  // 3 (partial). Unread anomaly on any of this owner's statements.
  const statementIds = statements.map((s) => s.id);
  const [anomalyRow] = statementIds.length
    ? await db
        .select({ c: sql<number>`count(*)` })
        .from(statementAnomalies)
        .where(
          and(
            inArray(statementAnomalies.statementId, statementIds),
            isNull(statementAnomalies.resolvedAt),
          ),
        )
    : [{ c: 0 }];
  const hasUnreadAnomaly = Number(anomalyRow?.c ?? 0) > 0;

  // 5. Maintenance escalation — tickets on owner villas open > 14 days.
  let openMaintenanceTickets = 0;
  if (villaIds.length > 0) {
    const cutoff14 = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const [mtRow] = await db
      .select({ c: sql<number>`count(*)` })
      .from(maintenanceTickets)
      .where(
        and(
          inArray(maintenanceTickets.villaId, villaIds),
          sql`${maintenanceTickets.status} NOT IN ('resolved','closed','cancelled')`,
          lt(maintenanceTickets.createdAt, cutoff14),
        ),
      );
    openMaintenanceTickets = Number(mtRow?.c ?? 0);
  }

  return computeRetentionRisk({
    payoutDriftPct,
    occupancyYoyPct,
    monthIndex: new Date().getMonth() + 1,
    daysSincePortalSignIn: 0, // no sign-in log wired — conservative
    hasUnreadAnomaly,
    statementRevisions3mo,
    openMaintenanceTickets,
  });
}
