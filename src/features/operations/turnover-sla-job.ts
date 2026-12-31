import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { queueNotification } from "@/features/notifications/services";
import { listJobOrganizationIds } from "@/features/jobs/per-org";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { applyCleaningPlan } from "./cleaning-plan";
import { catchUpReports } from "./cleaning-report";
import { lateLaundry } from "./linen";
import { warnAboutTeam } from "./team-week";
import { collectTurnoverSlaFlags } from "./turnover-sla-queries";
import { slaDedupeKey, type TurnoverSlaFlag } from "./turnover-sla-pure";

const ROLES = ["operations_manager", "property_manager"] as const;

/**
 * Notify the ops roles ONCE per (villa, day, state). Dedupe checks the whole
 * queue (any status) because queueNotification only suppresses still-queued rows.
 */
export async function notifyTurnoverSlaForOrg(
  organizationId: string,
  now: Date = new Date(),
): Promise<{ flagged: number; notified: number }> {
  const db = getDb();
  if (!db) return { flagged: 0, notified: 0 };
  const flags: TurnoverSlaFlag[] = await collectTurnoverSlaFlags(organizationId, now);
  let notified = 0;
  for (const f of flags) {
    const key = slaDedupeKey(f);
    const seen = rowsOf<{ n: string }>(
      await db.execute(sql`
        SELECT count(*)::text AS n FROM notification_queue
         WHERE organization_id = ${organizationId}::uuid AND dedupe_key LIKE ${key + ":%"}`),
    );
    if (Number(seen[0]?.n ?? 0) > 0) continue;
    for (const role of ROLES) {
      await queueNotification({
        organizationId,
        channel: "in_app",
        templateKey: "turnover_sla_alert",
        title: f.title,
        body: f.detail,
        priority: f.severity === "critical" ? "urgent" : "high",
        recipientType: "role",
        payload: { recipientRole: role, villaId: f.villaId, href: "/dashboard/operations/turnovers" },
        dedupeKey: `${key}:${role}`,
      });
    }
    notified++;
  }
  return { flagged: flags.length, notified };
}

/** Every 15 min: give out the cleanings of today and tomorrow, then turn SLA breaches into ops notifications (the Attention inbox reads live, no job needed). */
export async function runTurnoverSlaJob(_handle: JobRunHandle): Promise<JobOutcome> {
  const orgIds = await listJobOrganizationIds();
  let flagged = 0, notified = 0, failed = 0, given = 0;
  for (const org of orgIds) {
    try {
      try {
        const today = baliDate();
        for (const day of [today, addDaysIso(today, 1)]) given += (await applyCleaningPlan(org, day)).given;
      } catch (err) {
        console.error(`[turnover-sla] cleaning plan of org ${org} failed:`, err);
      }
      try {
        await catchUpReports(org);
        await lateLaundry(org);
      } catch (err) {
        console.error(`[turnover-sla] cleaners' reports of org ${org} failed:`, err);
      }
      // Once an hour is enough for the days ahead.
      if (new Date().getMinutes() < 15) {
        try {
          await warnAboutTeam(org);
        } catch (err) {
          console.error(`[turnover-sla] team week of org ${org} failed:`, err);
        }
      }
      const r = await notifyTurnoverSlaForOrg(org);
      flagged += r.flagged;
      notified += r.notified;
    } catch (err) {
      failed++;
      console.error(`[turnover-sla] org ${org} failed:`, err);
    }
  }
  return {
    status: failed > 0 && failed === orgIds.length && orgIds.length > 0 ? "failed" : "success",
    summary: `${flagged} turnover(s) at risk, ${notified} new alert(s), ${given} cleaning(s) given out, ${failed} org(s) failed.`,
    metrics: { orgs: orgIds.length, flagged, notified, failed, given },
  };
}
