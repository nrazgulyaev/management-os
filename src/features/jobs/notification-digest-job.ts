import "server-only";

import { and, eq, gte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { jobRuns } from "@/lib/db/schema/jobs";
import { bookingConflicts } from "@/lib/db/schema/integrations";
import { operationTasks } from "@/lib/db/schema/operations";
import { taskMaterialUsage } from "@/lib/db/schema/inventory";
import { forEachJobOrganization } from "./per-org";
import { orgOfProject, orgOfVilla, ownedRow } from "@/lib/tenancy/row-owner";
import { listLowStockItems } from "@/features/inventory/services";
import { queueNotification } from "@/features/notifications/services";
import { recordAuditEvent } from "@/features/audit/services";
import { DIGEST_TEMPLATE_KEY, digestDedupeKey } from "./notification-digest-dedupe";
import type { JobOutcome, JobRunHandle } from "./runner";

const DIGEST_TEMPLATE = DIGEST_TEMPLATE_KEY;
const DIGEST_ROLES = ["super_admin", "director", "operations_manager"];

// Re-export the pure helper so existing callers keep working.
export { digestDedupeKey };

interface DigestSnapshot {
  openConflicts: number;
  failedJobs24h: number;
  urgentTasks: number;
  lowStock: number;
  pendingBridge: number;
}

const EMPTY_SNAPSHOT: DigestSnapshot = {
  openConflicts: 0,
  failedJobs24h: 0,
  urgentTasks: 0,
  lowStock: 0,
  pendingBridge: 0,
};

const totalOf = (s: DigestSnapshot): number =>
  s.openConflicts + s.failedJobs24h + s.urgentTasks + s.lowStock + s.pendingBridge;

/** One company's counts. Must run inside that company's job scope. */
async function buildSnapshot(organizationId: string): Promise<DigestSnapshot> {
  const db = getDb();
  if (!db) return { ...EMPTY_SNAPSHOT };
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [conflicts] = await db
    .select({ c: sql<number>`count(*)` })
    .from(bookingConflicts)
    .where(
      and(
        eq(bookingConflicts.status, "open"),
        ownedRow(
          bookingConflicts.organizationId,
          organizationId,
          orgOfVilla(bookingConflicts.villaId),
        ),
      ),
    );

  const [failed] = await db
    .select({ c: sql<number>`count(*)` })
    .from(jobRuns)
    .where(
      and(
        eq(jobRuns.status, "failed"),
        gte(jobRuns.startedAt, oneDayAgo),
        eq(jobRuns.organizationId, organizationId),
      ),
    );

  const [urgent] = await db
    .select({ c: sql<number>`count(*)` })
    .from(operationTasks)
    .where(
      and(
        eq(operationTasks.priority, "urgent"),
        sql`${operationTasks.status} NOT IN ('completed','approved','cancelled')`,
        ownedRow(
          operationTasks.organizationId,
          organizationId,
          orgOfVilla(operationTasks.villaId),
          orgOfProject(operationTasks.projectId),
        ),
      ),
    );

  const [pendingBridge] = await db
    .select({ c: sql<number>`count(*)` })
    .from(taskMaterialUsage)
    .where(
      and(
        eq(taskMaterialUsage.financeBridgeStatus, "pending"),
        ownedRow(
          taskMaterialUsage.organizationId,
          organizationId,
          sql`(select _t.organization_id from operation_tasks _t where _t.id = ${taskMaterialUsage.taskId})`,
        ),
      ),
    );

  return {
    openConflicts: Number(conflicts?.c ?? 0),
    failedJobs24h: Number(failed?.c ?? 0),
    urgentTasks: Number(urgent?.c ?? 0),
    lowStock: (await listLowStockItems()).length,
    pendingBridge: Number(pendingBridge?.c ?? 0),
  };
}

function renderBody(snapshot: DigestSnapshot): string {
  const lines = [
    `Open booking conflicts: ${snapshot.openConflicts}`,
    `Failed jobs (24h): ${snapshot.failedJobs24h}`,
    `Urgent operation tasks: ${snapshot.urgentTasks}`,
    `Low-stock items: ${snapshot.lowStock}`,
    `Pending material-usage bridge: ${snapshot.pendingBridge}`,
  ];
  return lines.join("\n");
}

export async function runNotificationDigestJob(
  handle: JobRunHandle,
): Promise<JobOutcome> {
  if (!getDb()) {
    return {
      status: "failed",
      summary: "Database is not configured.",
      metrics: { openConflicts: 0, failedJobs24h: 0, urgentTasks: 0, lowStock: 0, pendingBridge: 0 },
      error: "DB unavailable",
    };
  }
  // Each company gets its own counts, addressed to its own staff.
  const sums: DigestSnapshot = { ...EMPTY_SNAPSHOT };
  let queued = 0;
  let deduped = 0;
  const results = await forEachJobOrganization(async (organizationId) => {
    const snapshot = await buildSnapshot(organizationId);
    for (const key of Object.keys(sums) as (keyof DigestSnapshot)[]) {
      sums[key] += snapshot[key];
    }
    const total = totalOf(snapshot);
    for (const role of DIGEST_ROLES) {
      const result = await queueNotification({
        organizationId,
        recipientType: "role",
        recipientId: undefined,
        channel: "in_app",
        templateKey: DIGEST_TEMPLATE,
        title: `Daily digest · ${total} item${total === 1 ? "" : "s"} need attention`,
        body: renderBody(snapshot),
        payload: {
          ...snapshot,
          recipientRole: role,
        },
        priority: total > 0 ? "normal" : "low",
        dedupeKey: `${digestDedupeKey(role)}:${organizationId}`,
      });
      if (!result) continue;
      if (result.status === "queued") queued++;
      else deduped++;
    }
  });
  for (const r of results) {
    if (r.error) {
      await handle.event("error", "Digest failed for organization", {
        organizationId: r.organizationId,
        error: r.error,
      });
    }
  }
  await handle.event("info", "Digest snapshots built", sums as unknown as Record<string, unknown>);

  await recordAuditEvent({
    actorUserId: null,
    action: "notification.digest.queued",
    entityType: "notification_queue",
    entityId: handle.id,
    after: { ...sums, queued, deduped },
  });

  return {
    status: "success",
    summary: `Queued ${queued} digest notification(s); deduped ${deduped}`,
    metrics: {
      ...sums,
      queued,
      deduped,
    },
  };
}
