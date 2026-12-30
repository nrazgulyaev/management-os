import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  checklistTemplateItems,
  checklistTemplates,
  operationTasks,
  taskChecklistItems,
  taskChecklists,
  preventiveSchedules,
} from "@/lib/db/schema";
import { villas, projects } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { computeNextDueOn } from "@/features/operations/scheduling";
import { templateItemRequiresPhoto } from "@/features/operations/checklists";
import { buildTaskCode } from "@/features/operations/codes";
import { nextDailyCounter } from "@/features/operations/services";
import { commonAreaTask, startCommonAreas } from "@/features/villa-care/common-areas";
import { baliDate } from "@/lib/stay-dates";
import type { JobOutcome, JobRunHandle } from "./runner";

/**
 * Re-implementation of the v4 generateDuePreventiveTasksAction logic that
 * doesn't require a server-action permission gate (the cron route already
 * verified CRON_SECRET, the manual run path verifies via requirePermission
 * before calling through).
 */
export async function runPreventiveTasksJob(handle: JobRunHandle): Promise<JobOutcome> {
  const db = getDb();
  if (!db) {
    return {
      status: "failed",
      summary: "Database is not configured.",
      metrics: { schedulesChecked: 0 },
      error: "DB unavailable",
    };
  }

  // The job runs at 05:00 in Bali, when the server's own date is still yesterday.
  const today = baliDate();
  await startCommonAreas(db, today).catch((e: unknown) => handle.event("error", `Common areas were not started: ${e instanceof Error ? e.message : "unknown error"}`));
  const due = await db
    .select()
    .from(preventiveSchedules)
    .where(eq(preventiveSchedules.status, "active"));

  let schedulesChecked = 0;
  let tasksCreated = 0;
  let checklistsAttached = 0;
  let skipped = 0;
  let errors = 0;

  for (const s of due) {
    schedulesChecked++;
    if (s.nextDueOn > today) {
      skipped++;
      continue;
    }
    if (s.lastGeneratedOn === today) {
      skipped++;
      continue;
    }

    try {
      const counter = await nextDailyCounter("OPS");
      const taskCode = buildTaskCode(counter);

      // CRON spans all orgs (no session). Resolve the new task's org from
      // the schedule's project chain: direct project_id, else villa->project.
      // The created task copies that org so per-org reads can see it.
      let organizationId: string | null = null;
      if (s.projectId) {
        const [p] = await db
          .select({ organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, s.projectId))
          .limit(1);
        organizationId = p?.organizationId ?? null;
      }
      if (!organizationId && s.villaId) {
        const [v] = await db
          .select({ organizationId: projects.organizationId })
          .from(villas)
          .leftJoin(projects, eq(projects.id, villas.projectId))
          .where(eq(villas.id, s.villaId))
          .limit(1);
        organizationId = v?.organizationId ?? null;
      }

      const next = computeNextDueOn({
        frequency: s.frequency as Parameters<typeof computeNextDueOn>[0]["frequency"],
        intervalDays: s.intervalDays,
        from: today,
      });
      const common = await commonAreaTask(db, s, organizationId, today);
      if (common === "moved") {
        await db.update(preventiveSchedules).set({ lastGeneratedOn: today, nextDueOn: next }).where(eq(preventiveSchedules.id, s.id));
        skipped++;
        continue;
      }
      const assignedTo = common?.assignedTo ?? s.assignedTo;

      const [task] = await db
        .insert(operationTasks)
        .values({
          organizationId,
          taskCode,
          title: s.name,
          category: s.category,
          priority: s.priority,
          source: "preventive",
          taskTypeId: s.taskTypeId,
          villaId: s.villaId,
          projectId: s.projectId,
          ...common,
          assignedTo,
          scheduledFor: today,
          status: assignedTo ? "scheduled" : "open",
        })
        .returning({ id: operationTasks.id });

      if (s.checklistTemplateId) {
        const [tpl] = await db
          .select({ id: checklistTemplates.id })
          .from(checklistTemplates)
          .where(eq(checklistTemplates.id, s.checklistTemplateId))
          .limit(1);
        if (tpl) {
          const [cl] = await db
            .insert(taskChecklists)
            .values({ taskId: task.id, templateId: tpl.id, status: "open" })
            .returning({ id: taskChecklists.id });
          const items = await db
            .select()
            .from(checklistTemplateItems)
            .where(eq(checklistTemplateItems.templateId, tpl.id));
          if (items.length > 0) {
            await db.insert(taskChecklistItems).values(
              items.map((it) => ({
                checklistId: cl.id,
                templateItemId: it.id,
                section: it.section,
                label: it.label,
                itemType: it.itemType,
                isRequired: it.isRequired,
                sortOrder: it.sortOrder,
                photoRequired: templateItemRequiresPhoto(it.itemType),
                status: "pending",
              })),
            );
          }
          checklistsAttached++;
        }
      }

      await db
        .update(preventiveSchedules)
        .set({ lastGeneratedOn: today, nextDueOn: next })
        .where(eq(preventiveSchedules.id, s.id));

      tasksCreated++;
      await handle.event("info", `Generated ${taskCode} from schedule ${s.name}`, {
        scheduleId: s.id,
        nextDueOn: next,
      });

      await recordAuditEvent({
        actorUserId: null,
        action: "operations.preventive.generate.cron",
        entityType: "preventive_schedule",
        entityId: s.id,
        after: { taskId: task.id, nextDueOn: next },
      });
    } catch (e) {
      errors++;
      const message = e instanceof Error ? e.message : "unknown error";
      await handle.event("error", `Schedule ${s.name} failed: ${message}`, {
        scheduleId: s.id,
      });
    }
  }

  const status =
    errors > 0 && tasksCreated > 0
      ? "partial_success"
      : errors > 0 && tasksCreated === 0
        ? "failed"
        : "success";

  return {
    status,
    summary: `Checked ${schedulesChecked} · created ${tasksCreated} · skipped ${skipped} · errors ${errors}`,
    metrics: {
      schedulesChecked,
      tasksCreated,
      checklistsAttached,
      skipped,
      errors,
    },
    error: errors > 0 ? `${errors} schedule(s) failed` : undefined,
  };
}
