import "server-only";

import { and, asc, eq, gte, inArray, notInArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { maintenanceTemplates, villaMaintenancePlans } from "@/lib/db/schema/maintenance-intelligence";
import { operationTasks, operationTaskTypes } from "@/lib/db/schema/operations";
import { projects, villas } from "@/lib/db/schema/projects";
import { appUsers } from "@/lib/db/schema/identity";
import { loadOccupancyFacts, type DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso, baliDate, occupiedRanges } from "@/features/availability/villa-availability";
import {
  CARE,
  CARE_HORIZON_DAYS,
  CARE_KINDS,
  dayReason,
  moveVisit,
  suggestCare,
  visitOn,
  dayPart,
  type CareKind,
  type CarePlan,
  type CareTask,
  type CareVilla,
} from "./care-plan";
import { daysOf } from "./rhythm";

/** One visit as the calendar shows it. */
export interface CareVisit {
  key: string;
  villaId: string;
  kind: CareKind;
  date: string;
  /** HH:MM in Bali; null when the task has no hour. */
  time: string | null;
  state: "suggested" | "planned" | "done";
  /** Why this day, or what now stands in the way. */
  reason: string;
  planId?: string;
  taskId?: string;
  assignee?: string | null;
  late?: boolean;
  /** Guests came to stand in the way of a planned visit. */
  clash?: { to: string; time: string } | "nowhere";
}

export interface CareBoard {
  /** At least one villa has a care plan. */
  setUp: boolean;
  visits: CareVisit[];
  stuck: { villaId: string; kind: CareKind; due: string }[];
}

export const CLOSED_TASK = ["cancelled", "archived"];
const DONE_TASK = ["completed", "approved", "needs_review"];

const kindByTemplate = (category: string) => CARE_KINDS.find((k) => k === category);
const kindByTaskType = (key: string) => CARE_KINDS.find((k) => CARE[k].taskTypeKey === key);

/** Suggestions start tomorrow once the working day has begun in Bali. */
export function firstCareDay(now: Date): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Makassar", hour: "2-digit", hourCycle: "h23" }).format(now));
  return hour < 9 ? baliDate(now) : addDaysIso(baliDate(now), 1);
}

export async function listCarePlans(executor: DbExecutor, organizationId: string) {
  const rows = await executor
    .select({ plan: villaMaintenancePlans, category: maintenanceTemplates.category })
    .from(villaMaintenancePlans)
    .innerJoin(maintenanceTemplates, eq(maintenanceTemplates.id, villaMaintenancePlans.templateId))
    .where(
      and(
        eq(villaMaintenancePlans.organizationId, organizationId),
        inArray(villaMaintenancePlans.status, ["active", "paused"]),
        inArray(maintenanceTemplates.category, [...CARE_KINDS]),
      ),
    )
    .orderBy(asc(villaMaintenancePlans.status), asc(villaMaintenancePlans.nextDueAt), asc(villaMaintenancePlans.id));
  return rows.map((r) => ({ ...r.plan, kind: kindByTemplate(r.category)! }));
}

/**
 * Planned and done visits since `since`, and suggested ones for the next
 * CARE_HORIZON_DAYS. The period on the screen does not change the suggestions.
 */
export async function loadCareBoard(input: {
  organizationId: string;
  since?: string;
  now?: Date;
  executor?: DbExecutor;
}): Promise<CareBoard> {
  const db = input.executor ?? getDb();
  if (!db) return { setUp: false, visits: [], stuck: [] };
  const now = input.now ?? new Date();
  const today = baliDate(now);
  const from = firstCareDay(now);
  const to = addDaysIso(today, CARE_HORIZON_DAYS);
  // Far enough back to see the last visit of a slow rhythm.
  const tasksSince = [input.since ?? today, addDaysIso(today, -200)].sort()[0]!;

  const villaRows = await db
    .select({ id: villas.id })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(projects.organizationId, input.organizationId), notInArray(villas.status, ["archived", "out_of_service"])));
  const villaIds = villaRows.map((v) => v.id);
  if (villaIds.length === 0) return { setUp: false, visits: [], stuck: [] };

  const [planRows, taskRows, facts] = await Promise.all([
    listCarePlans(db, input.organizationId),
    db
      .select({
        id: operationTasks.id,
        villaId: operationTasks.villaId,
        date: operationTasks.scheduledFor,
        dueAt: operationTasks.dueAt,
        status: operationTasks.status,
        typeKey: operationTaskTypes.key,
        assignee: appUsers.fullName,
      })
      .from(operationTasks)
      .innerJoin(operationTaskTypes, eq(operationTaskTypes.id, operationTasks.taskTypeId))
      .leftJoin(appUsers, eq(appUsers.id, operationTasks.assignedTo))
      .where(
        and(
          eq(operationTasks.organizationId, input.organizationId),
          inArray(operationTasks.villaId, villaIds),
          inArray(operationTaskTypes.key, CARE_KINDS.map((k) => CARE[k].taskTypeKey)),
          notInArray(operationTasks.status, CLOSED_TASK),
          gte(operationTasks.scheduledFor, tasksSince),
        ),
      ),
    loadOccupancyFacts(db, villaIds, addDaysIso(today, -1), addDaysIso(to, 1)),
  ]);

  const byVilla = new Map<string, CareVilla>();
  for (const [id, f] of facts) {
    byVilla.set(id, { ranges: occupiedRanges(f, { now }), checkoutTime: f.turnover.checkoutTime, checkinTime: f.turnover.checkinTime });
  }

  // One plan per villa and kind: the one that is due first.
  const plans = new Map<string, CarePlan>();
  for (const p of planRows) {
    const key = `${p.villaId} ${p.kind}`;
    if (p.status !== "active" || plans.has(key)) continue;
    plans.set(key, {
      id: p.id,
      villaId: p.villaId,
      kind: p.kind,
      everyDays: daysOf(p),
      nextDue: p.nextDueAt ? baliDate(p.nextDueAt) : today,
      minutes: p.durationMinutes,
      withGuests: p.canBeDoneWhileOccupied && !p.requiresVillaEmpty && ["none", "low"].includes(p.guestDisruptionLevel),
      emptyOnly: p.requiresVillaEmpty,
    });
  }

  const tasks = taskRows.flatMap((t) => {
    const kind = kindByTaskType(t.typeKey);
    return kind && t.villaId && t.date ? [{ ...t, villaId: t.villaId, date: t.date, kind }] : [];
  });
  const { suggestions, stuck } = suggestCare({
    plans: [...plans.values()],
    villas: byVilla,
    tasks: tasks.map((t): CareTask => ({ id: t.id, villaId: t.villaId, kind: t.kind, date: t.date })),
    from,
    to,
  });

  const visits: CareVisit[] = tasks.map((t) => {
    const villa = byVilla.get(t.villaId)!;
    const done = DONE_TASK.includes(t.status);
    const visit: CareVisit = {
      key: t.id,
      villaId: t.villaId,
      kind: t.kind,
      date: t.date,
      time: t.dueAt ? baliTime(t.dueAt) : null,
      state: done ? "done" : "planned",
      reason: done || t.date < today || t.date > to ? "" : dayReason(dayPart(villa.ranges, t.date), villa),
      taskId: t.id,
      assignee: t.assignee,
    };
    if (!done && t.status !== "in_progress" && t.date >= from && t.date <= to) {
      const plan = plans.get(`${t.villaId} ${t.kind}`);
      const rule = plan ?? CARE[t.kind];
      if (!visitOn(rule, villa, t.date)) {
        const other = moveVisit({ rule, everyDays: rule.everyDays, villa, date: t.date, from, to });
        visit.clash = other ? { to: other.date, time: other.time } : "nowhere";
      }
    }
    return visit;
  });
  for (const s of suggestions) {
    visits.push({
      key: `${s.planId} ${s.date}`,
      villaId: s.villaId,
      kind: s.kind,
      date: s.date,
      time: s.time,
      state: "suggested",
      reason: s.part === "guests" ? "Guests are staying, this can be done around them" : dayReason(s.part, byVilla.get(s.villaId)!),
      planId: s.planId,
      late: s.late,
    });
  }
  return { setUp: plans.size > 0, visits, stuck: stuck.map(({ villaId, kind, due }) => ({ villaId, kind, due })) };
}

function baliTime(at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Makassar", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}
