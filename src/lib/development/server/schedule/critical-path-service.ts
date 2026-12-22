import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { projects } from "@/lib/db/schema/projects";
import {
  projectTasks,
  taskDependencies,
  workPackages,
} from "@/lib/db/schema/work-packages";
import {
  computeCriticalPath,
  type DependencyType,
  type DependencyInput,
  type TaskInput,
} from "./critical-path-helpers";
import { errorText } from "@/lib/errors/user-error-pure";

/**
 * PROD-8 — critical-path recompute, shared by the "Recompute" button, the
 * automatic recompute after task / dependency edits, and the nightly cron.
 *
 * Not a server action (this module is not "use server"), so it is never
 * reachable as an RPC: callers authenticate first and pass the org. The
 * project must belong to that org, and every read and write is scoped to it.
 * Before PROD-8 the only caller was an unscheduled cron that also failed on
 * requireInternalUser(), so production never had a computed critical path.
 */
export type CriticalPathOutcome = {
  taskCount: number;
  criticalCount: number;
  criticalPathDuration: number;
  projectStart: Date | null;
  projectEnd: Date | null;
};

export class CriticalPathCycleError extends Error {}

export async function recomputeCriticalPathForProject(input: {
  projectId: string;
  organizationId: string;
}): Promise<CriticalPathOutcome | null> {
  const db = requireDb();
  const { projectId, organizationId } = input;

  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .limit(1);
  if (!project) return null;

  return db.transaction(async (tx) => {
    const tasks = await tx
      .select({
        id: projectTasks.id,
        plannedStart: projectTasks.plannedStart,
        plannedFinish: projectTasks.plannedFinish,
        durationDays: projectTasks.durationDays,
      })
      .from(projectTasks)
      .innerJoin(workPackages, eq(workPackages.id, projectTasks.workPackageId))
      .where(
        and(
          eq(workPackages.projectId, projectId),
          eq(projectTasks.organizationId, organizationId),
        ),
      );
    if (tasks.length === 0) {
      return { taskCount: 0, criticalCount: 0, criticalPathDuration: 0, projectStart: null, projectEnd: null };
    }
    const taskIds = tasks.map((t) => t.id);
    const deps = await tx
      .select()
      .from(taskDependencies)
      .where(
        and(
          inArray(taskDependencies.predecessorId, taskIds),
          inArray(taskDependencies.successorId, taskIds),
        ),
      );

    const taskInputs: TaskInput[] = tasks.map((t) => ({
      id: t.id,
      plannedStart: new Date(t.plannedStart),
      plannedFinish: new Date(t.plannedFinish),
      durationDays: t.durationDays ?? 1,
    }));
    const depInputs: DependencyInput[] = deps.map((d) => ({
      predecessorId: d.predecessorId,
      successorId: d.successorId,
      type: d.dependencyType as DependencyType,
      lagDays: d.lagDays,
    }));
    const cp = computeCriticalPath(taskInputs, depInputs);
    if (cp.detectedCycles.length > 0) {
      throw new CriticalPathCycleError(
        `Cannot compute the critical path — the dependencies form a loop involving ${cp.detectedCycles[0].length} tasks.`,
      );
    }

    const now = new Date();
    for (const r of cp.results) {
      await tx
        .update(projectTasks)
        .set({
          isOnCriticalPath: r.isOnCriticalPath,
          earlyStart: r.earlyStart.toISOString().slice(0, 10),
          earlyFinish: r.earlyFinish.toISOString().slice(0, 10),
          lateStart: r.lateStart.toISOString().slice(0, 10),
          lateFinish: r.lateFinish.toISOString().slice(0, 10),
          totalFloatDays: r.totalFloatDays,
          cpLastComputedAt: now,
        })
        .where(and(eq(projectTasks.id, r.taskId), eq(projectTasks.organizationId, organizationId)));
    }

    return {
      taskCount: cp.results.length,
      criticalCount: cp.results.filter((r) => r.isOnCriticalPath).length,
      criticalPathDuration: cp.criticalPathDuration,
      projectStart: cp.projectStartDate,
      projectEnd: cp.projectEndDate,
    };
  });
}

/** Project of a task (org-scoped), for recompute after a task edit. */
export async function projectIdForTask(taskId: string, organizationId: string): Promise<string | null> {
  const db = requireDb();
  const [row] = await db
    .select({ projectId: workPackages.projectId })
    .from(projectTasks)
    .innerJoin(workPackages, eq(workPackages.id, projectTasks.workPackageId))
    .where(and(eq(projectTasks.id, taskId), eq(projectTasks.organizationId, organizationId)))
    .limit(1);
  return row?.projectId ?? null;
}

/**
 * Best-effort recompute after an edit. A schedule change must never fail
 * because the critical path could not be derived (e.g. a dependency loop
 * the user is still fixing) — the nightly run / button will retry.
 */
export async function recomputeCriticalPathAfterEdit(
  taskId: string,
  organizationId: string,
): Promise<void> {
  try {
    const projectId = await projectIdForTask(taskId, organizationId);
    if (projectId) await recomputeCriticalPathForProject({ projectId, organizationId });
  } catch (err) {
    console.warn("critical path recompute after edit skipped:", errorText(err));
  }
}
