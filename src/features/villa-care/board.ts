import "server-only";

import { and, asc, eq, gte, inArray, lte, notInArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { maintenanceTemplates, villaMaintenancePlans } from "@/lib/db/schema/maintenance-intelligence";
import { operationTasks, operationTaskTypes, preventiveSchedules } from "@/lib/db/schema/operations";
import { projects, villas } from "@/lib/db/schema/projects";
import { appUsers } from "@/lib/db/schema/identity";
import { loadOccupancyFacts, type DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso, baliDate, occupiedRanges } from "@/features/availability/villa-availability";
import {
  CARE,
  CARE_HORIZON_DAYS,
  CARE_KINDS,
  dayReason,
  makeCrew,
  settleVisits,
  suggestCare,
  takeCommonArea,
  takeOther,
  weeklyWork,
  dayPart,
  type CareKind,
  type CarePlan,
  type CareTask,
  type CareVilla,
} from "./care-plan";
import { commonDays, COMMON_AREAS } from "./common-areas-pure";
import { groundskeepers } from "./keepers";
import { daysOf } from "./rhythm";
import { loadDaysOff, loadWorkNorms } from "@/features/operations/work-norms";
import { clockOf, isOff, minutesOf, spent, wayBetween, type WorkNorms } from "@/features/operations/workday-pure";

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
  /** The hour the visit gets when the day is put in order; differs from `time` when two visits share an hour. */
  fits?: string;
  late?: false | "guests" | "full";
  /** A planned visit that cannot stay: guests came, or its person has too much that day or a day off. `to` null: no day suits. */
  clash?: { why: "guests" | "full" | "off"; to: string | null; time: string | null; workerId: string | null };
  /** Who would do a suggested visit. */
  workerId?: string | null;
}

/** One day of the person who looks after pools, gardens and common areas. */
export interface KeeperDay {
  date: string;
  off: boolean;
  /** Minutes of planned work, the ways included, and how many more are suggested. */
  planned: number;
  suggested: number;
  visits: number;
}

export interface CareTeam {
  norms: WorkNorms;
  people: { id: string; name: string; days: KeeperDay[] }[];
  /** Minutes in a usual week. */
  need: number;
  have: number;
}

export interface CareBoard {
  /** At least one villa has a care plan. */
  setUp: boolean;
  visits: CareVisit[];
  stuck: { villaId: string; kind: CareKind; due: string; why: "guests" | "full" }[];
  team: CareTeam | null;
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
  if (!db) return { setUp: false, visits: [], stuck: [], team: null };
  const now = input.now ?? new Date();
  const today = baliDate(now);
  const from = firstCareDay(now);
  const to = addDaysIso(today, CARE_HORIZON_DAYS);
  // Far enough back to see the last visit of a slow rhythm.
  const tasksSince = [input.since ?? today, addDaysIso(today, -200)].sort()[0]!;

  const villaRows = await db
    .select({ id: villas.id, place: villas.projectId })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(projects.organizationId, input.organizationId), notInArray(villas.status, ["archived", "out_of_service"])));
  const villaIds = villaRows.map((v) => v.id);
  if (villaIds.length === 0) return { setUp: false, visits: [], stuck: [], team: null };

  const [planRows, taskRows, facts, norms, daysOff, keepers, commons] = await Promise.all([
    listCarePlans(db, input.organizationId),
    db
      .select({
        id: operationTasks.id,
        villaId: operationTasks.villaId,
        date: operationTasks.scheduledFor,
        dueAt: operationTasks.dueAt,
        status: operationTasks.status,
        minutes: operationTasks.estimatedMinutes,
        assignedTo: operationTasks.assignedTo,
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
    loadWorkNorms(db, input.organizationId),
    loadDaysOff(db, input.organizationId),
    groundskeepers(db, input.organizationId),
    db
      .select({ projectId: projects.id, status: preventiveSchedules.status, frequency: preventiveSchedules.frequency, intervalDays: preventiveSchedules.intervalDays, next: preventiveSchedules.nextDueOn })
      .from(preventiveSchedules)
      .innerJoin(projects, eq(projects.id, preventiveSchedules.projectId))
      .innerJoin(operationTaskTypes, eq(operationTaskTypes.id, preventiveSchedules.taskTypeId))
      .where(and(eq(projects.organizationId, input.organizationId), eq(operationTaskTypes.key, COMMON_AREAS.taskTypeKey), eq(preventiveSchedules.status, "active"))),
  ]);
  const crew = makeCrew(norms, keepers.map((k) => ({ id: k.id, off: (date: string) => isOff(daysOff.get(k.id), date) })));

  // Everything else that is already in the keepers' days, repairs and common areas among it.
  const otherRows =
    keepers.length === 0
      ? []
      : await db
          .select({ id: operationTasks.id, date: operationTasks.scheduledFor, dueAt: operationTasks.dueAt, minutes: operationTasks.estimatedMinutes, assignedTo: operationTasks.assignedTo, projectId: operationTasks.projectId, typeKey: operationTaskTypes.key })
          .from(operationTasks)
          .leftJoin(operationTaskTypes, eq(operationTaskTypes.id, operationTasks.taskTypeId))
          .where(
            and(
              eq(operationTasks.organizationId, input.organizationId),
              inArray(operationTasks.assignedTo, keepers.map((k) => k.id)),
              notInArray(operationTasks.status, CLOSED_TASK),
              gte(operationTasks.scheduledFor, today),
              lte(operationTasks.scheduledFor, to),
            ),
          )
          .orderBy(asc(operationTasks.dueAt), asc(operationTasks.id));
  const others = otherRows.filter((t) => !kindByTaskType(t.typeKey ?? ""));
  for (const t of others) {
    const minutes = t.minutes ?? 30;
    takeOther(crew, { workerId: t.assignedTo, date: t.date!, start: t.dueAt && baliDate(t.dueAt) === t.date ? Math.max(0, minutesOf(baliTime(t.dueAt)) - minutes) : null, minutes, place: t.projectId ?? undefined });
  }
  for (const c of keepers.length > 0 ? commons : []) {
    const every = commonDays(c);
    // The daily job makes today's task; coming days are only expected.
    for (let d = c.next; every > 0 && d <= to; d = addDaysIso(d, every)) {
      const made = others.some((t) => t.typeKey === COMMON_AREAS.taskTypeKey && t.projectId === c.projectId && t.date === d);
      if (d >= from && !made) takeCommonArea(crew, d, COMMON_AREAS.minutes, c.projectId);
    }
  }

  const placeOf = new Map(villaRows.map((v) => [v.id, v.place]));
  const byVilla = new Map<string, CareVilla>();
  for (const [id, f] of facts) {
    byVilla.set(id, { ranges: occupiedRanges(f, { now }), checkoutTime: f.turnover.checkoutTime, checkinTime: f.turnover.checkinTime, place: placeOf.get(id) });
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
  const settled = settleVisits({
    visits: tasks
      .filter((t) => t.date >= today && t.date <= to)
      .map((t) => {
        const plan = plans.get(`${t.villaId} ${t.kind}`);
        const minutes = t.minutes ?? plan?.minutes ?? CARE[t.kind].minutes;
        return {
          id: t.id,
          villaId: t.villaId,
          kind: t.kind,
          date: t.date,
          start: t.dueAt ? Math.max(0, minutesOf(baliTime(t.dueAt)) - minutes) : null,
          workerId: t.assignedTo,
          fixed: t.date < from || !["open", "scheduled"].includes(t.status),
          everyDays: plan?.everyDays ?? CARE[t.kind].everyDays,
          rule: { ...(plan ?? CARE[t.kind]), minutes },
        };
      }),
    villas: byVilla,
    crew,
    from,
    to,
  });
  const { suggestions, stuck } = suggestCare({
    crew,
    plans: [...plans.values()],
    villas: byVilla,
    tasks: tasks.map((t): CareTask => ({ id: t.id, villaId: t.villaId, kind: t.kind, date: settled.get(t.id)?.move?.to ?? t.date })),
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
      time: t.dueAt ? startOf(t.dueAt, t.minutes) : null,
      state: done ? "done" : "planned",
      reason: done || t.date < today || t.date > to ? "" : dayReason(dayPart(villa.ranges, t.date), villa),
      taskId: t.id,
      assignee: t.assignee,
    };
    const now = settled.get(t.id);
    if (now?.move) visit.clash = { why: now.move.why, to: now.move.to, time: now.move.start === null ? null : clockOf(now.move.start), workerId: now.move.workerId };
    else if (now && now.start !== null) visit.fits = clockOf(now.start);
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
      workerId: s.workerId,
    });
  }
  const way = wayBetween(norms);
  const names = new Map(keepers.map((k) => [k.id, k.name]));
  const week = Array.from({ length: TEAM_DAYS }, (_, i) => addDaysIso(today, i));
  const team: CareTeam = {
    norms,
    people: crew.keepers.flatMap((k) =>
      k.id === null
        ? []
        : [
            {
              id: k.id,
              name: names.get(k.id)!,
              days: week.map((date) => {
                const all = k.days.get(date) ?? [];
                const planned = spent(all.filter((x) => !x.soft), way);
                return { date, off: k.off(date), planned, suggested: spent(all, way) - planned, visits: all.length };
              }),
            },
          ],
    ),
    ...weeklyWork({ plans: [...plans.values()], common: commons.map((c) => ({ minutes: COMMON_AREAS.minutes, everyDays: commonDays(c) })), norms, daysOff: keepers.map((k) => daysOff.get(k.id)?.weekdays.length ?? 0) }),
  };
  return { setUp: plans.size > 0, visits, stuck: stuck.map(({ villaId, kind, due, why }) => ({ villaId, kind, due, why })), team };
}

/** Days ahead shown and checked for people. */
export const TEAM_DAYS = 7;

/** A task is due when it ends; the calendar shows when it starts. */
const startOf = (dueAt: Date, minutes: number | null) => clockOf(Math.max(0, minutesOf(baliTime(dueAt)) - (minutes ?? 0)));

function baliTime(at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Makassar", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}
