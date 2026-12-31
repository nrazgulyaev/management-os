import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { appUsers, roles, userRoles } from "@/lib/db/schema/identity";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { queueNotification } from "@/features/notifications/services";
import { loadCareBoard, TEAM_DAYS, type CareBoard } from "@/features/villa-care/board";
import { dayTrouble, workedMinutes } from "./cleaning-plan-pure";
import { loadCleaningPlan, withComingCleanings } from "./cleaning-plan";
import { loadDaysOff } from "./work-norms";
import type { DayOff } from "./workday-pure";
import { teamWarnings, type CleaningDay, type PersonWeek, type TeamWarning } from "./team-week-pure";

/** The coming days of everybody who cleans villas and looks after pools and gardens, and what they cannot manage. */

export interface TeamWeek {
  dates: string[];
  people: PersonWeek[];
  warnings: TeamWarning[];
}

export async function loadTeamWeek(organizationId: string, now = new Date()): Promise<TeamWeek & { board: CareBoard }> {
  const today = baliDate(now);
  const dates = Array.from({ length: TEAM_DAYS }, (_, i) => addDaysIso(today, i));
  const [board, plans] = await Promise.all([loadCareBoard({ organizationId, now }), Promise.all(dates.map((d) => loadCleaningPlan(organizationId, d, now)))]);
  const cleaning: CleaningDay[] = plans.map((plan) => {
    const { slots } = withComingCleanings(plan);
    const codes = new Map(plan.villas.map((v) => [v.villaId, v.villaCode]));
    const names = new Map(plan.cleaners.map((c) => [c.id, c.name]));
    const trouble = dayTrouble(plan.input, slots, plan.clock);
    return {
      date: plan.day,
      late: trouble.late.map((l) => ({ villa: codes.get(l.villaId)!, ready: l.ready, guest: l.guest })),
      waiting: trouble.waiting.map((w) => ({ villa: codes.get(w.villaId)!, taskId: w.taskId.startsWith("coming:") ? null : w.taskId })),
      over: trouble.over.map((o) => ({ name: names.get(o.cleanerId) ?? "Someone", why: o.why, villas: o.villas })),
    };
  });
  const cleaners = new Map(plans.flatMap((p) => p.roster).map((c) => [c.id, c.name]));
  const people: PersonWeek[] = [...cleaners].map(([id, name]) => ({
    id,
    name,
    role: "cleaner",
    days: plans.map((plan) => {
      const { slots } = withComingCleanings(plan);
      const mine = slots.filter((s) => s.cleanerId === id);
      const done = plan.finished.filter((f) => f.cleanerId === id);
      const usual = new Map(plan.tasks.map((t) => [t.id, t.minutes]));
      const length = (x: { taskId: string; villaId: string; start: Date; end: Date }) =>
        workedMinutes(x.start.getTime(), x.end.getTime(), usual.get(x.taskId) ?? plan.norm.get(x.villaId)?.checkout ?? 120);
      const sum = (list: { taskId: string; villaId: string; start: Date; end: Date }[]) => list.reduce((n, x) => n + length(x), 0);
      return {
        date: plan.day,
        off: plan.roster.find((c) => c.id === id)?.off ?? false,
        planned: sum(mine.filter((s) => s.kind !== "proposed")) + sum(done),
        suggested: sum(mine.filter((s) => s.kind === "proposed")),
        visits: mine.length + done.length,
        over: mine.some((s) => s.over),
      };
    }),
  }));
  const crowded = new Set(board.visits.flatMap((v) => (v.clash && v.clash.why !== "guests" ? [v.date] : [])));
  for (const p of board.team?.people ?? []) people.push({ ...p, role: "keeper", days: p.days.map((d) => ({ ...d, over: crowded.has(d.date) })) });
  return { dates, people, warnings: teamWarnings(cleaning, board), board };
}

export interface StaffRow {
  id: string;
  name: string;
  role: "cleaner" | "keeper";
  off: DayOff;
}

/** Everybody whose days off the plan has to know. */
export async function listTeamDaysOff(organizationId: string): Promise<StaffRow[]> {
  const db = getDb();
  if (!db) return [];
  const [rows, off] = await Promise.all([
    db
      .select({ id: appUsers.id, name: appUsers.fullName, keeper: sql<boolean>`bool_or(${roles.key} = 'groundskeeper')` })
      .from(appUsers)
      .innerJoin(userRoles, eq(userRoles.userId, appUsers.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(appUsers.organizationId, organizationId), eq(appUsers.status, "active"), inArray(roles.key, ["housekeeper", "housekeeping_supervisor", "groundskeeper"])))
      .groupBy(appUsers.id)
      .orderBy(sql`3`, appUsers.fullName),
    loadDaysOff(db, organizationId),
  ]);
  return rows.map((r) => ({ id: r.id, name: r.name, role: r.keeper ? "keeper" : "cleaner", off: off.get(r.id) ?? { weekdays: [], awayFrom: null, awayTo: null } }));
}

/** Tells the managers about the coming days once; again when it changes. */
export async function warnAboutTeam(organizationId: string, now = new Date()): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  const today = baliDate(now);
  // Today is watched by the turnover alerts.
  const list = (await loadTeamWeek(organizationId, now)).warnings.filter((w) => w.date === null || w.date > today);
  let told = 0;
  for (const w of list) {
    const [seen] = Array.from(await db.execute(sql`select 1 from notification_queue where organization_id = ${organizationId}::uuid and dedupe_key like ${`team-load:${organizationId}:${w.key}:%`} limit 1`));
    if (seen) continue;
    for (const role of ["operations_manager", "property_manager"]) {
      await queueNotification({
        organizationId,
        channel: "in_app",
        templateKey: "team_load",
        title: w.title,
        body: w.lines.join(" "),
        priority: w.urgent ? "high" : "normal",
        recipientType: "role",
        payload: { recipientRole: role, href: "/dashboard/operations/care" },
        dedupeKey: `team-load:${organizationId}:${w.key}:${role}`,
      });
    }
    told++;
  }
  return told;
}
