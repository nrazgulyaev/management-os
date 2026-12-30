import "server-only";

import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import {
  maintenanceTemplates,
  maintenanceWindowSuggestions,
  villaMaintenancePlans,
} from "@/lib/db/schema/maintenance-intelligence";
import { villas } from "@/lib/db/schema/projects";
import { operationTasks } from "@/lib/db/schema/operations";
import { loadOccupancyFacts } from "@/features/availability/occupancy";
import { addDaysIso, baliDate, occupiedRanges, type OccupancyFacts, type OccupiedRange } from "@/features/availability/villa-availability";
import {
  type CalendarBlockLike,
  calculateNextDueAt,
  enumerateCandidateWindows,
  scoreWindowCandidates,
  type DisruptionLevel,
  type Frequency,
} from "./scheduling-pure";

const BALI_AHEAD_MS = 8 * 3_600_000;

/** Nights taken in the villa as hours: guests leave in the morning and come in the afternoon. */
function busyHours(r: OccupiedRange, t: OccupancyFacts["turnover"]): CalendarBlockLike {
  const stay = r.reason === "guest_booking" || r.reason === "owner_stay";
  return {
    blockType: stay || r.reason === "maintenance_block" ? r.reason : "out_of_order",
    status: "active",
    startsAt: `${r.from}T${stay ? t.checkinTime.slice(0, 5) : "00:00"}:00+08:00`,
    endsAt: `${r.to}T${stay ? t.checkoutTime.slice(0, 5) : "00:00"}:00+08:00`,
  };
}

/**
 * V9D — DB-aware scheduling. Pure logic in `scheduling-pure.ts`.
 */

export interface SuggestWindowsResult {
  planId: string;
  suggestions: Array<{
    start: string;
    end: string;
    date: string;
    score: number;
    reason: string;
    conflictCount: number;
  }>;
}

/**
 * Compute candidate windows for a plan, filter against calendar blocks,
 * score, and persist as `maintenance_window_suggestions`. Stale
 * `suggested` rows for the plan are cleared first so the surface stays
 * tidy on re-run.
 */
export async function suggestMaintenanceWindows(
  planId: string,
  horizonDays = 14,
): Promise<SuggestWindowsResult> {
  const db = getDb();
  if (!db) return { planId, suggestions: [] };

  // TENANCY: the planId is client-supplied through suggestMaintenanceWindowsAction.
  // Scope the lookup so a foreign-org plan reads as "not found" before any
  // villa-block/project read, suggestion DELETE, or suggestion INSERT runs.
  const organizationId = await requireOrgId();
  const [plan] = await db
    .select({
      p: villaMaintenancePlans,
      tCategory: maintenanceTemplates.category,
    })
    .from(villaMaintenancePlans)
    .leftJoin(
      maintenanceTemplates,
      eq(maintenanceTemplates.id, villaMaintenancePlans.templateId),
    )
    .where(and(
      eq(villaMaintenancePlans.id, planId),
      eq(villaMaintenancePlans.organizationId, organizationId),
    ))
    .limit(1);
  if (!plan) return { planId, suggestions: [] };

  const now = new Date();
  const today = baliDate(now);
  const from = new Date(`${today}T00:00:00Z`);
  const until = new Date(from.getTime() + horizonDays * 24 * 60 * 60 * 1000);

  // Bookings, holds and owner stays themselves, not their copies in the calendar.
  const facts = (await loadOccupancyFacts(db, [plan.p.villaId], today, addDaysIso(today, horizonDays + 1))).get(plan.p.villaId);
  const blocks = facts ? occupiedRanges(facts, { now }).map((r) => busyHours(r, facts.turnover)) : [];

  // Pull same-category preventive tasks already scheduled across the
  // project — used to penalise clustering.
  const projectId = plan.p.projectId;
  const category = plan.tCategory ?? "general";
  let sameCategoryDateCounts: Record<string, number> = {};
  let totalVillasInProject = 0;
  if (projectId) {
    const [{ c }] = await db
      .select({ c: sql<number>`count(*)` })
      .from(villas)
      .where(
        and(eq(villas.projectId, projectId), ne(villas.status, "archived")),
      );
    totalVillasInProject = Number(c ?? 0);

    const sameCat = await db
      .select({
        scheduledFor: operationTasks.scheduledFor,
        villaId: operationTasks.villaId,
      })
      .from(operationTasks)
      .where(
        and(
          eq(operationTasks.projectId, projectId),
          eq(operationTasks.category, "maintenance"),
          eq(operationTasks.source, "preventive"),
          inArray(operationTasks.status, [
            "open",
            "in_progress",
            "needs_review",
          ]),
        ),
      );
    sameCategoryDateCounts = sameCat.reduce<Record<string, number>>((acc, r) => {
      const d = r.scheduledFor as unknown as string | null;
      if (!d || !r.villaId) return acc;
      acc[d] = (acc[d] ?? 0) + 1;
      return acc;
    }, {});
  }

  // Morning, and the hours after a check-out. A plan may have its own hour. All are Bali hours.
  const own = plan.p.preferredTimeWindowStart as unknown as string | null;
  const candidates = (own ? [own] : ["09:00", "12:00"])
    .flatMap((hour) => enumerateCandidateWindows({ from, until, durationMinutes: plan.p.durationMinutes, preferredTimeWindowStart: hour }))
    .map((c) => ({ ...c, start: new Date(c.start.getTime() - BALI_AHEAD_MS), end: new Date(c.end.getTime() - BALI_AHEAD_MS) }))
    .filter((c) => c.start > now);

  const scored = scoreWindowCandidates({
    candidates,
    villaBlocks: blocks,
    constraints: {
      category,
      durationMinutes: plan.p.durationMinutes,
      canBeDoneWhileOccupied: plan.p.canBeDoneWhileOccupied,
      guestDisruptionLevel:
        plan.p.guestDisruptionLevel as DisruptionLevel,
      requiresVillaEmpty: plan.p.requiresVillaEmpty,
      preferredWeekdays: plan.p.preferredWeekdays,
      avoidWeekdays: plan.p.avoidWeekdays,
      preferredTimeWindowStart:
        (plan.p.preferredTimeWindowStart as unknown as string | null) ?? null,
      preferredTimeWindowEnd:
        (plan.p.preferredTimeWindowEnd as unknown as string | null) ?? null,
    },
    sameCategoryDateCounts,
    totalVillasInProject,
  });

  // Persist top-N suggestions, replacing prior `suggested` rows.
  await db
    .delete(maintenanceWindowSuggestions)
    .where(
      and(
        eq(maintenanceWindowSuggestions.villaMaintenancePlanId, planId),
        eq(maintenanceWindowSuggestions.status, "suggested"),
      ),
    );
  // One hour a day is enough to choose from.
  const top = scored.filter((s, i) => scored.findIndex((o) => o.date === s.date) === i).slice(0, 5);
  if (top.length > 0) {
    await db.insert(maintenanceWindowSuggestions).values(
      top.map((s) => ({
        organizationId: plan.p.organizationId,
        villaMaintenancePlanId: planId,
        villaId: plan.p.villaId,
        suggestedStart: new Date(s.start),
        suggestedEnd: new Date(s.end),
        score: String(s.score),
        reason: s.reason,
        conflictCount: s.conflictCount,
        status: "suggested",
      })),
    );
  }
  return { planId, suggestions: top };
}

/**
 * Advance the plan's `next_due_at` after a task is generated. Pure-ish
 * — calls `calculateNextDueAt` and persists the result.
 */
export async function advancePlanNextDueAt(
  planId: string,
  completedAt?: Date,
  // TENANCY: when a request path eventually calls this with a client-supplied
  // planId, it must pass its resolved org so a foreign-org plan reads as "not
  // found" before the next_due_at UPDATE. System/batch callers that have
  // already org-scoped their plan selection can omit it. Mirrors the
  // `expectedOrgId` guard on generateTaskFromPlan.
  expectedOrgId?: string | null,
): Promise<Date | null> {
  const db = getDb();
  if (!db) return null;
  const planFilter = expectedOrgId
    ? and(
        eq(villaMaintenancePlans.id, planId),
        eq(villaMaintenancePlans.organizationId, expectedOrgId),
      )
    : eq(villaMaintenancePlans.id, planId);
  const [plan] = await db
    .select()
    .from(villaMaintenancePlans)
    .where(planFilter)
    .limit(1);
  if (!plan) return null;
  const next = calculateNextDueAt({
    frequency: plan.frequency as Frequency,
    intervalDays: plan.intervalDays,
    lastCompletedAt: completedAt ?? plan.nextDueAt ?? null,
  });
  await db
    .update(villaMaintenancePlans)
    .set({ nextDueAt: next, updatedAt: new Date() })
    .where(planFilter);
  return next;
}
