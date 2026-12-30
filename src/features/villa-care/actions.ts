"use server";

import { revalidatePath } from "next/cache";
import { and, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DB } from "@/lib/db/client";
import { maintenanceTemplates, villaMaintenancePlans } from "@/lib/db/schema/maintenance-intelligence";
import { operationTasks, operationTaskTypes, preventiveSchedules } from "@/lib/db/schema/operations";
import { projects, villas } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { AuthorizationError, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import type { DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { buildOpsCodeRandom, TASK_CODE_PREFIX } from "@/features/operations/codes";
import { CLOSED_TASK, listCarePlans, loadCareBoard } from "./board";
import { CARE, CARE_KINDS, nextUncovered, type CareKind } from "./care-plan";
import { commonAreaType, listCommonAreas, lockCommonAreas, newSchedule } from "./common-areas";
import { COMMON_RHYTHMS, commonFrequency } from "./common-areas-pure";
import { groundskeepers } from "./keepers";
import { daysOf, frequencyOf } from "./rhythm";

/**
 * Turning suggested care visits into tasks for the team, moving and cancelling
 * them, and the rules they follow. A visit takes hours, not nights: it never
 * closes the villa for sale.
 */

type Outcome<T = object> = ({ ok: true } & T) | { ok: false; error: string };
interface Who {
  db: DB;
  organizationId: string;
  userId: string | null;
}

async function run<I, T>(
  permission: string,
  schema: z.ZodType<I>,
  input: unknown,
  fn: (input: I, who: Who) => Promise<Outcome<T>>,
): Promise<Outcome<T>> {
  try {
    const ctx = await requirePermission(permission);
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the values." };
    const db = getDb();
    if (!db) return { ok: false, error: "Database is not configured." };
    const out = await fn(parsed.data, { db, organizationId: await requireOrgId(), userId: ctx.appUser?.id ?? null });
    for (const path of ["/dashboard/bookings", "/dashboard/bookings/calendar", "/dashboard/operations/care", "/dashboard/operations/tasks"]) {
      revalidatePath(path);
    }
    return out;
  } catch (err) {
    if (err instanceof AuthorizationError) return { ok: false, error: "Your role does not allow this." };
    throw err;
  }
}

/** One change of a company's care at a time, so two people cannot plan the same visit twice. */
const locked = <T>(who: Who, fn: (tx: DbExecutor) => Promise<T>): Promise<T> =>
  who.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"villa-care:" + who.organizationId}, 0))`);
    return fn(tx);
  });

const baliMoment = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);

/**
 * The shared catalogues hold one row per kind of work, the same for every
 * company. A new installation starts without them.
 */
async function ensureCatalogue(tx: DbExecutor): Promise<{ templates: Map<CareKind, string>; types: Map<CareKind, string> }> {
  await tx
    .insert(maintenanceTemplates)
    .values(
      CARE_KINDS.map((k) => ({
        key: CARE[k].templateKey,
        name: CARE[k].label,
        category: k,
        defaultFrequency: frequencyOf(CARE[k].everyDays).frequency,
        defaultDurationMinutes: CARE[k].minutes,
        canBeDoneWhileOccupied: CARE[k].withGuests,
        guestDisruptionLevel: CARE[k].withGuests ? "low" : "medium",
      })),
    )
    .onConflictDoNothing({ target: maintenanceTemplates.key });
  await tx
    .insert(operationTaskTypes)
    .values(CARE_KINDS.map((k) => ({ key: CARE[k].taskTypeKey, name: CARE[k].label, category: "maintenance", isSystem: true })))
    .onConflictDoNothing({ target: operationTaskTypes.key });
  const templates = await tx
    .select({ id: maintenanceTemplates.id, key: maintenanceTemplates.key })
    .from(maintenanceTemplates)
    .where(inArray(maintenanceTemplates.key, CARE_KINDS.map((k) => CARE[k].templateKey)));
  const types = await tx
    .select({ id: operationTaskTypes.id, key: operationTaskTypes.key })
    .from(operationTaskTypes)
    .where(inArray(operationTaskTypes.key, CARE_KINDS.map((k) => CARE[k].taskTypeKey)));
  return {
    templates: new Map(CARE_KINDS.map((k) => [k, templates.find((t) => t.key === CARE[k].templateKey)!.id])),
    types: new Map(CARE_KINDS.map((k) => [k, types.find((t) => t.key === CARE[k].taskTypeKey)!.id])),
  };
}

const planSchema = z.object({
  visits: z.array(z.object({ planId: z.string().uuid(), date: z.string().date() })).min(1).max(500),
});

/** Makes a task of each chosen suggestion that still holds. */
export async function planCareVisitsAction(input: { visits: { planId: string; date: string }[] }): Promise<Outcome<{ planned: number; skipped: number }>> {
  return run<z.infer<typeof planSchema>, { planned: number; skipped: number }>("maintenance_intelligence.generate", planSchema, input, async ({ visits }, who) => {
    const wanted = new Set(visits.map((v) => `${v.planId} ${v.date}`));
    const taskIds = await locked(who, async (tx) => {
      // Bookings may have changed since the page was opened: only days that are still suggested count.
      const board = await loadCareBoard({ organizationId: who.organizationId, executor: tx });
      const chosen = board.visits.filter((v) => v.state === "suggested" && wanted.has(v.key));
      if (chosen.length === 0) return [];
      const [plans, { types }] = [await listCarePlans(tx, who.organizationId), await ensureCatalogue(tx)];
      const planOf = new Map(plans.map((p) => [p.id, p]));
      const keepers = await groundskeepers(tx, who.organizationId);
      const made = await tx
        .insert(operationTasks)
        .values(
          chosen.map((v) => {
            const plan = planOf.get(v.planId!)!;
            const keeper = v.kind === "ac" ? undefined : keepers.sort((a, b) => a.load - b.load)[0];
            if (keeper) keeper.load++;
            return {
              organizationId: who.organizationId,
              taskCode: buildOpsCodeRandom(TASK_CODE_PREFIX),
              taskTypeId: types.get(v.kind)!,
              villaId: v.villaId,
              projectId: plan.projectId,
              title: CARE[v.kind].label,
              description: `${v.reason}.`,
              category: "maintenance",
              priority: plan.priority,
              status: keeper ? "scheduled" : "open",
              assignedTo: keeper?.id ?? null,
              source: "preventive",
              scheduledFor: v.date,
              dueAt: baliMoment(v.date, v.time!),
              estimatedMinutes: plan.durationMinutes,
              createdBy: who.userId,
            };
          }),
        )
        .returning({ id: operationTasks.id });
      for (const planId of new Set(chosen.map((v) => v.planId!))) {
        const plan = planOf.get(planId)!;
        const days = daysOf(plan);
        const mine = board.visits.filter((v) => v.villaId === plan.villaId && v.kind === plan.kind && (v.state !== "suggested" || wanted.has(v.key)));
        const due = nextUncovered(plan.nextDueAt ? baliDate(plan.nextDueAt) : baliDate(), days, mine.map((v) => v.date));
        await setNextDue(tx, who, planId, due);
      }
      return made.map((t) => t.id);
    });
    if (taskIds.length === 0) return { ok: false, error: "Bookings have changed and these days no longer suit. Look at the new suggestions." };
    await recordAuditEvent({
      actorUserId: who.userId,
      action: "villa_care.plan",
      entityType: "operation_task",
      entityId: taskIds.length === 1 ? taskIds[0]! : null,
      after: { taskIds },
    });
    return { ok: true, planned: taskIds.length, skipped: wanted.size - taskIds.length };
  });
}

const setNextDue = (tx: DbExecutor, who: Who, planId: string, date: string) =>
  tx
    .update(villaMaintenancePlans)
    .set({ nextDueAt: baliMoment(date, "09:00"), updatedAt: new Date() })
    .where(and(eq(villaMaintenancePlans.id, planId), eq(villaMaintenancePlans.organizationId, who.organizationId)));

const OPEN_TASK = ["open", "scheduled"];
const taskSchema = z.object({ taskId: z.string().uuid() });

/** Moves a planned visit away from guests who came later, to the day the calendar offers. */
export async function moveCareVisitAction(input: { taskId: string }): Promise<Outcome<{ date: string }>> {
  return run<{ taskId: string }, { date: string }>("maintenance_intelligence.generate", taskSchema, input, async ({ taskId }, who) => {
    const moved = await locked(who, async (tx) => {
      const board = await loadCareBoard({ organizationId: who.organizationId, executor: tx });
      const visit = board.visits.find((v) => v.taskId === taskId);
      if (!visit?.clash || visit.clash === "nowhere") return null;
      const [row] = await tx
        .update(operationTasks)
        .set({ scheduledFor: visit.clash.to, dueAt: baliMoment(visit.clash.to, visit.clash.time), updatedAt: new Date() })
        .where(and(eq(operationTasks.id, taskId), eq(operationTasks.organizationId, who.organizationId), inArray(operationTasks.status, OPEN_TASK)))
        .returning({ id: operationTasks.id });
      return row ? { from: visit.date, to: visit.clash.to } : null;
    });
    if (!moved) return { ok: false, error: "There is nothing to move any more. Refresh the page." };
    await recordAuditEvent({ actorUserId: who.userId, action: "villa_care.move", entityType: "operation_task", entityId: taskId, before: { date: moved.from }, after: { date: moved.to } });
    return { ok: true, date: moved.to };
  });
}

/** Cancels a planned visit; the calendar then suggests a day again. */
export async function cancelCareVisitAction(input: { taskId: string }): Promise<Outcome> {
  return run("maintenance_intelligence.generate", taskSchema, input, async ({ taskId }, who) => {
    const cancelled = await locked(who, async (tx) => {
      const [task] = await tx
        .select({ villaId: operationTasks.villaId, date: operationTasks.scheduledFor, typeKey: operationTaskTypes.key })
        .from(operationTasks)
        .innerJoin(operationTaskTypes, eq(operationTaskTypes.id, operationTasks.taskTypeId))
        .where(and(eq(operationTasks.id, taskId), eq(operationTasks.organizationId, who.organizationId), inArray(operationTasks.status, OPEN_TASK)))
        .limit(1);
      const kind = CARE_KINDS.find((k) => CARE[k].taskTypeKey === task?.typeKey);
      if (!task?.date || !task.villaId || !kind) return false;
      await tx
        .update(operationTasks)
        .set({ status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() })
        .where(and(eq(operationTasks.id, taskId), eq(operationTasks.organizationId, who.organizationId)));
      for (const plan of await listCarePlans(tx, who.organizationId)) {
        if (plan.villaId === task.villaId && plan.kind === kind && plan.nextDueAt && baliDate(plan.nextDueAt) > task.date) {
          await setNextDue(tx, who, plan.id, task.date);
        }
      }
      return true;
    });
    if (!cancelled) return { ok: false, error: "This visit has started or is already closed. Open the task to change it." };
    await recordAuditEvent({ actorUserId: who.userId, action: "villa_care.cancel", entityType: "operation_task", entityId: taskId });
    return { ok: true };
  });
}

const rule = z.object({
  everyDays: z.number().int().min(1).max(3650),
  minutes: z.number().int().min(15, "A visit takes at least 15 minutes.").max(480, "A visit takes at most 8 hours."),
  withGuests: z.boolean(),
  villaIds: z.array(z.string().uuid()).max(500),
});
const rulesSchema = z.object({ ac: rule, pool: rule, garden: rule });
export type CareRules = z.infer<typeof rulesSchema>;

/** Saves how often each kind of care repeats and which villas have it. */
export async function saveCareRulesAction(input: CareRules): Promise<Outcome<{ villas: number }>> {
  return run("maintenance_intelligence.write", rulesSchema, input, async (rules, who) => {
    const villaCount = await locked(who, async (tx) => {
      const own = await tx
        .select({ id: villas.id, projectId: villas.projectId })
        .from(villas)
        .innerJoin(projects, eq(projects.id, villas.projectId))
        .where(and(eq(projects.organizationId, who.organizationId), notInArray(villas.status, ["archived", "out_of_service"])));
      const { templates } = await ensureCatalogue(tx);
      const plans = await listCarePlans(tx, who.organizationId);
      const today = baliDate();
      const covered = new Set<string>();
      for (const kind of CARE_KINDS) {
        const r = rules[kind];
        const chosen = new Set(r.villaIds);
        const values = {
          ...frequencyOf(r.everyDays),
          durationMinutes: r.minutes,
          canBeDoneWhileOccupied: r.withGuests,
          guestDisruptionLevel: r.withGuests ? "low" : "medium",
          status: "active",
          updatedAt: new Date(),
        };
        const visited = await openVisitVillas(tx, who, kind, today);
        for (const villa of own) {
          const mine = plans.filter((p) => p.villaId === villa.id && p.kind === kind);
          if (!chosen.has(villa.id)) {
            const active = mine.filter((p) => p.status === "active").map((p) => p.id);
            if (active.length > 0) {
              await tx
                .update(villaMaintenancePlans)
                .set({ status: "paused", updatedAt: new Date() })
                .where(and(inArray(villaMaintenancePlans.id, active), eq(villaMaintenancePlans.organizationId, who.organizationId)));
            }
            continue;
          }
          covered.add(villa.id);
          // Active plans come first in the list, the one due first on top.
          const plan = mine[0];
          if (plan) {
            // A faster rhythm must not wait for the old, slower one.
            const latest = addDaysIso(today, r.everyDays);
            const tooFar = !visited.has(villa.id) && (!plan.nextDueAt || baliDate(plan.nextDueAt) > latest);
            await tx
              .update(villaMaintenancePlans)
              .set({ ...values, ...(tooFar ? { nextDueAt: baliMoment(latest, "09:00") } : {}) })
              .where(and(eq(villaMaintenancePlans.id, plan.id), eq(villaMaintenancePlans.organizationId, who.organizationId)));
          } else {
            await tx.insert(villaMaintenancePlans).values({
              ...values,
              organizationId: who.organizationId,
              villaId: villa.id,
              projectId: villa.projectId,
              templateId: templates.get(kind)!,
              planName: CARE[kind].label,
              nextDueAt: baliMoment(today, "09:00"),
              createdBy: who.userId,
            });
          }
        }
      }
      return covered.size;
    });
    await recordAuditEvent({ actorUserId: who.userId, action: "villa_care.rules", entityType: "villa_maintenance_plan", entityId: null, after: rules });
    return { ok: true, villas: villaCount };
  });
}

/** Villas that already have a visit of this kind ahead: their next due day follows from it. */
async function openVisitVillas(tx: DbExecutor, who: Who, kind: CareKind, today: string): Promise<Set<string>> {
  const rows = await tx
    .select({ villaId: operationTasks.villaId })
    .from(operationTasks)
    .innerJoin(operationTaskTypes, eq(operationTaskTypes.id, operationTasks.taskTypeId))
    .where(
      and(
        eq(operationTasks.organizationId, who.organizationId),
        eq(operationTaskTypes.key, CARE[kind].taskTypeKey),
        notInArray(operationTasks.status, CLOSED_TASK),
        gte(operationTasks.scheduledFor, today),
      ),
    );
  return new Set(rows.flatMap((r) => (r.villaId ? [r.villaId] : [])));
}

const commonSchema = z.object({
  complexes: z.array(z.object({ id: z.string().uuid(), everyDays: z.number().int().refine((d) => COMMON_RHYTHMS.some((r) => r.days === d), "Choose how often from the list.") })).min(1).max(200),
});

/** How often the common areas of each complex are cleaned; from tomorrow. */
export async function saveCommonAreasAction(input: z.infer<typeof commonSchema>): Promise<Outcome> {
  return run("maintenance_intelligence.write", commonSchema, input, async ({ complexes }, who) => {
    const tomorrow = addDaysIso(baliDate(), 1);
    await who.db.transaction(async (tx) => {
      await lockCommonAreas(tx);
      const typeId = await commonAreaType(tx);
      // Only complexes of this company: the ids come from the browser.
      const own = new Map((await listCommonAreas(tx, who.organizationId)).map((c) => [c.id, c]));
      for (const c of complexes) {
        const now = own.get(c.id);
        if (!now || now.everyDays === c.everyDays) continue;
        if (now.scheduleId) {
          await tx
            .update(preventiveSchedules)
            .set(c.everyDays === 0 ? { status: "paused", updatedAt: new Date() } : { status: "active", ...commonFrequency(c.everyDays), nextDueOn: tomorrow, updatedAt: new Date() })
            .where(eq(preventiveSchedules.id, now.scheduleId));
        } else {
          await tx.insert(preventiveSchedules).values({ ...newSchedule(c.id, typeId, c.everyDays || 1, tomorrow), status: c.everyDays === 0 ? "paused" : "active" });
        }
      }
    });
    await recordAuditEvent({ actorUserId: who.userId, action: "villa_care.common_areas", entityType: "preventive_schedule", entityId: null, after: { complexes } });
    return { ok: true };
  });
}
