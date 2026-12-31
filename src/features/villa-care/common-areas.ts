import "server-only";

import { and, asc, eq, exists, inArray, lt, notExists, notInArray, sql } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import type { DbExecutor } from "@/features/availability/occupancy";
import { appUsers, roles, userRoles } from "@/lib/db/schema/identity";
import { operationTasks, operationTaskTypes, preventiveSchedules } from "@/lib/db/schema/operations";
import { projects, villas } from "@/lib/db/schema/projects";
import { COMMON_AREAS, commonDays, commonDue, commonFrequency } from "./common-areas-pure";
import { loadDaysOff, loadWorkNorms } from "@/features/operations/work-norms";
import { isOff } from "@/features/operations/workday-pure";
import { groundskeepers } from "./keepers";

/**
 * Common areas belong to a complex, not to a villa, so their rhythm is a
 * preventive schedule of the project. The daily job turns it into tasks.
 */

export async function commonAreaType(tx: DbExecutor): Promise<string> {
  await tx
    .insert(operationTaskTypes)
    .values({ key: COMMON_AREAS.taskTypeKey, name: COMMON_AREAS.label, category: "maintenance", isSystem: true })
    .onConflictDoNothing({ target: operationTaskTypes.key });
  const [row] = await tx.select({ id: operationTaskTypes.id }).from(operationTaskTypes).where(eq(operationTaskTypes.key, COMMON_AREAS.taskTypeKey)).limit(1);
  return row!.id;
}

/** Saving the rules and the daily job must not both create the schedule of one complex. */
export const lockCommonAreas = (tx: DbExecutor) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('common-areas', 0))`);

export const newSchedule = (projectId: string, taskTypeId: string, days: number, nextDueOn: string) => ({
  projectId,
  taskTypeId,
  name: COMMON_AREAS.label,
  category: "maintenance",
  ...commonFrequency(days),
  nextDueOn,
});

const villasOf = (tx: DbExecutor) =>
  tx.select({ one: sql`1` }).from(villas).where(and(eq(villas.projectId, projects.id), notInArray(villas.status, ["archived", "out_of_service"])));

/** Every complex with villas, and how often its common areas are cleaned. Null: nobody has decided yet. */
export async function listCommonAreas(db: DbExecutor, organizationId: string) {
  const rows = await db
    .select({ id: projects.id, name: projects.name, scheduleId: preventiveSchedules.id, status: preventiveSchedules.status, frequency: preventiveSchedules.frequency, intervalDays: preventiveSchedules.intervalDays })
    .from(projects)
    .leftJoin(operationTaskTypes, eq(operationTaskTypes.key, COMMON_AREAS.taskTypeKey))
    .leftJoin(preventiveSchedules, and(eq(preventiveSchedules.projectId, projects.id), eq(preventiveSchedules.taskTypeId, operationTaskTypes.id)))
    .where(and(eq(projects.organizationId, organizationId), exists(villasOf(db))))
    .orderBy(asc(projects.name));
  return rows.map((r) => ({ id: r.id, name: r.name, scheduleId: r.scheduleId, everyDays: r.scheduleId ? commonDays({ status: r.status!, frequency: r.frequency!, intervalDays: r.intervalDays }) : null }));
}

/** A company with a gardener on the team gets daily cleaning of common areas in each complex until somebody chooses otherwise. */
export async function startCommonAreas(db: DB, today: string): Promise<number> {
  return db.transaction(async (tx) => {
    await lockCommonAreas(tx);
    const typeId = await commonAreaType(tx);
    const fresh = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          exists(villasOf(tx)),
          exists(
            tx
              .select({ one: sql`1` })
              .from(appUsers)
              .innerJoin(userRoles, eq(userRoles.userId, appUsers.id))
              .innerJoin(roles, eq(roles.id, userRoles.roleId))
              .where(and(eq(appUsers.organizationId, projects.organizationId), eq(appUsers.status, "active"), eq(roles.key, "groundskeeper"))),
          ),
          notExists(tx.select({ one: sql`1` }).from(preventiveSchedules).where(and(eq(preventiveSchedules.projectId, projects.id), eq(preventiveSchedules.taskTypeId, typeId)))),
        ),
      );
    if (fresh.length > 0) await tx.insert(preventiveSchedules).values(fresh.map((p) => newSchedule(p.id, typeId, 1, today)));
    return fresh.length;
  });
}

/**
 * What the generator adds to a task of common areas: its hours and the gardener
 * with the least work. An older visit nobody started moves to today instead of
 * a second one piling up; null then.
 */
export async function commonAreaTask(
  db: DbExecutor,
  s: { taskTypeId: string | null; projectId: string | null; assignedTo: string | null },
  organizationId: string | null,
  today: string,
): Promise<{ assignedTo: string | null; dueAt: Date; estimatedMinutes: number } | "moved" | null> {
  if (!s.taskTypeId || !s.projectId || !organizationId) return null;
  const [type] = await db.select({ key: operationTaskTypes.key }).from(operationTaskTypes).where(eq(operationTaskTypes.id, s.taskTypeId)).limit(1);
  if (type?.key !== COMMON_AREAS.taskTypeKey) return null;
  const [norms, daysOff, keepers] = await Promise.all([loadWorkNorms(db, organizationId), loadDaysOff(db, organizationId), groundskeepers(db, organizationId)]);
  const onDuty = keepers.filter((k) => !isOff(daysOff.get(k.id), today));
  // Everybody who does this rests today: it waits for the next day.
  if (keepers.length > 0 && onDuty.length === 0) return "moved";
  const busy = await db
    .select({ assignedTo: operationTasks.assignedTo, dueAt: operationTasks.dueAt })
    .from(operationTasks)
    .where(and(eq(operationTasks.organizationId, organizationId), eq(operationTasks.taskTypeId, s.taskTypeId), eq(operationTasks.scheduledFor, today), inArray(operationTasks.status, ["open", "scheduled", "in_progress"])));
  // One complex after another, the way between them included.
  const dueFor = (id: string | null) => {
    const before = busy.filter((b) => b.assignedTo === id && b.dueAt).map((b) => b.dueAt!.getTime());
    const first = commonDue(today, norms.opens);
    return before.length > 0 ? new Date(Math.max(first.getTime(), Math.max(...before) + (norms.driveMinutes + COMMON_AREAS.minutes) * 60_000)) : first;
  };
  const waiting = await db
    .update(operationTasks)
    .set({ scheduledFor: today, dueAt: dueFor(onDuty.length === 1 ? onDuty[0]!.id : null), updatedAt: new Date() })
    .where(
      and(
        eq(operationTasks.organizationId, organizationId),
        eq(operationTasks.projectId, s.projectId),
        eq(operationTasks.taskTypeId, s.taskTypeId),
        eq(operationTasks.source, "preventive"),
        inArray(operationTasks.status, ["open", "scheduled"]),
        lt(operationTasks.scheduledFor, today),
      ),
    )
    .returning({ id: operationTasks.id });
  if (waiting.length > 0) return "moved";
  const [keeper] = s.assignedTo && !isOff(daysOff.get(s.assignedTo), today) ? [{ id: s.assignedTo }] : onDuty.sort((a, b) => a.load - b.load);
  return { assignedTo: keeper?.id ?? null, dueAt: dueFor(keeper?.id ?? null), estimatedMinutes: COMMON_AREAS.minutes };
}
