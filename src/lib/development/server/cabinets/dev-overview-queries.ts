import "server-only";

import { unstable_cache } from "next/cache";
import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";

/**
 * Sprint TASK-7-DATA-PART-2 — Dev OS Overview / Command Center queries.
 *
 * The `/development-os/page.tsx` cabinet needs three reads: projects
 * rollup, team roster, and the latest qs-cost-analyst agent run for
 * the AI band. All org-scoped via requireOrgId() (TENANT-1).
 *
 * PERF (Phase 4): the two slowest-changing Command Center rollups
 * (getActiveProjectsRollup, getTeamRoster) are cached per-org via
 * unstable_cache. Same two rules as getPortfolioMetrics: org is resolved
 * OUTSIDE the cache (requireOrgId reads cookies, banned inside) and passed
 * as a key-part; only the raw `::text` rows are cached (no bigint), with
 * the Number()/initials mapping done live outside.
 */

export interface OverviewProjectRow {
  projectId: string;
  projectCode: string;
  name: string;
  status: string;
  managementStatus: string;
  villaCount: number;
}

export async function getActiveProjectsRollup(): Promise<OverviewProjectRow[]> {
  const orgId = await requireOrgId().catch(() => null);
  if (!orgId) return [];
  const data = await unstable_cache(
    async (): Promise<{
      id: string;
      project_code: string;
      name: string;
      status: string;
      management_status: string;
      villa_count: string;
    }[]> => {
      const db = getDb();
      if (!db) return [];
      const rows = await db.execute<{
        id: string;
        project_code: string;
        name: string;
        status: string;
        management_status: string;
        villa_count: string;
      }>(sql`
        SELECT p.id::text                                AS id,
               p.slug                             AS project_code,
               p.name                                     AS name,
               p.status                                   AS status,
               p.management_status                        AS management_status,
               COUNT(v.id)::text                          AS villa_count
          FROM projects p
          LEFT JOIN villas v ON v.project_id = p.id
         WHERE p.organization_id = ${orgId}
           AND p.status IN ('active','planning','under_construction','managed')
         GROUP BY p.id, p.slug, p.name, p.status, p.management_status
         ORDER BY p.slug
         LIMIT 12
      `);
      return rowsOf<{
        id: string;
        project_code: string;
        name: string;
        status: string;
        management_status: string;
        villa_count: string;
      }>(rows);
    },
    ["dev", "active-projects-rollup", orgId],
    { revalidate: 120 },
  )();
  return data.map((r) => ({
    projectId: r.id,
    projectCode: r.project_code,
    name: r.name,
    status: r.status,
    managementStatus: r.management_status,
    villaCount: Number(r.villa_count),
  }));
}

export interface ProjectProgressRow {
  projectId: string;
  location: string;
  photoUrl: string | null;
  /** Share of planned working days that is done, 0 to 100. Null: no tasks yet. */
  donePct: number | null;
  /** The task in progress that has to finish first. */
  currentTask: string | null;
  lateTasks: number;
  /** Last planned finish in the schedule, else the target handover date. */
  finish: string | null;
}

/** How far each building project is, from its schedule. */
export async function getProjectProgress(): Promise<ProjectProgressRow[]> {
  const orgId = await requireOrgId();
  const db = getDb();
  if (!db) return [];
  type Raw = {
    id: string; location: string; photo: string | null; done_pct: string | null; current_task: string | null; late: string; finish: string | null;
  };
  const rows = await db.execute<Raw>(sql`
    SELECT p.id::text AS id, p.location, p.hero_image_url AS photo,
           t.done_pct::text AS done_pct, t.current_task, COALESCE(t.late, 0)::text AS late,
           COALESCE(t.finish, p.target_handover_date)::text AS finish
      FROM projects p
      LEFT JOIN LATERAL (
        SELECT round(sum((k.planned_finish - k.planned_start + 1)
                         * CASE WHEN k.status = 'completed' THEN 100 ELSE COALESCE(k.progress_percentage, 0) END)
                     / sum(k.planned_finish - k.planned_start + 1)) AS done_pct,
               (array_agg(k.name ORDER BY k.planned_finish) FILTER (WHERE k.status = 'in_progress'))[1] AS current_task,
               count(*) FILTER (WHERE k.status <> 'completed' AND k.planned_finish < (now() AT TIME ZONE 'Asia/Makassar')::date) AS late,
               max(k.planned_finish) AS finish
          FROM project_tasks k
          JOIN work_packages w ON w.id = k.work_package_id
         WHERE w.project_id = p.id AND k.organization_id = ${orgId} AND k.status <> 'cancelled'
      ) t ON true
     WHERE p.organization_id = ${orgId}
       AND p.status IN ('active','planning','under_construction','managed')
  `);
  return rowsOf<Raw>(rows).map((r) => ({
    projectId: r.id,
    location: r.location,
    photoUrl: r.photo,
    donePct: r.done_pct === null ? null : Number(r.done_pct),
    currentTask: r.current_task,
    lateTasks: Number(r.late),
    finish: r.finish,
  }));
}

export interface UpcomingTaskRow {
  taskId: string;
  name: string;
  projectName: string;
  projectSlug: string;
  /** What happens on `date`. */
  event: "starts" | "due" | "late";
  date: string;
  start: string;
  finish: string;
}

/** Unfinished work that starts or has to finish within `days`, late work first. */
export async function getUpcomingTasks(days = 30, limit = 5): Promise<UpcomingTaskRow[]> {
  const orgId = await requireOrgId();
  const db = getDb();
  if (!db) return [];
  type Raw = { id: string; name: string; project_name: string; slug: string; event: UpcomingTaskRow["event"]; date: string; start: string; finish: string };
  const rows = await db.execute<Raw>(sql`
    WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Makassar')::date AS d)
    SELECT k.id::text AS id, k.name, p.name AS project_name, p.slug,
           CASE WHEN k.planned_finish < today.d THEN 'late'
                WHEN k.status IN ('planned','ready_to_start') AND k.planned_start >= today.d THEN 'starts' ELSE 'due' END AS event,
           (CASE WHEN k.status IN ('planned','ready_to_start') AND k.planned_start >= today.d THEN k.planned_start ELSE k.planned_finish END)::text AS date,
           k.planned_start::text AS start, k.planned_finish::text AS finish
      FROM project_tasks k
      CROSS JOIN today
      JOIN work_packages w ON w.id = k.work_package_id
      JOIN projects p ON p.id = w.project_id AND p.organization_id = ${orgId}
     WHERE k.organization_id = ${orgId} AND k.status NOT IN ('completed','cancelled')
       AND (CASE WHEN k.status IN ('planned','ready_to_start') AND k.planned_start >= today.d THEN k.planned_start ELSE k.planned_finish END) <= today.d + ${days}::int
     ORDER BY date, k.name
     LIMIT ${limit}
  `);
  return rowsOf<Raw>(rows).map((r) => ({ taskId: r.id, name: r.name, projectName: r.project_name, projectSlug: r.slug, event: r.event, date: r.date, start: r.start, finish: r.finish }));
}

export interface TeamRosterRow {
  userId: string;
  fullName: string;
  email: string;
  initials: string;
  primaryRole: string | null;
}

export async function getTeamRoster(): Promise<TeamRosterRow[]> {
  const orgId = await requireOrgId().catch(() => null);
  if (!orgId) return [];
  const data = await unstable_cache(
    async (): Promise<{
      id: string;
      full_name: string;
      email: string;
      role_key: string | null;
    }[]> => {
      const db = getDb();
      if (!db) return [];
      const rows = await db.execute<{
        id: string;
        full_name: string;
        email: string;
        role_key: string | null;
      }>(sql`
        SELECT u.id::text                                AS id,
               u.full_name                                AS full_name,
               u.email                                    AS email,
               MIN(r.key)                                 AS role_key
          FROM app_users u
          LEFT JOIN user_roles ur ON ur.user_id = u.id
          LEFT JOIN roles      r  ON r.id = ur.role_id
         WHERE u.organization_id = ${orgId}
           AND u.status = 'active'
         GROUP BY u.id, u.full_name, u.email
         ORDER BY u.full_name
         LIMIT 12
      `);
      return rowsOf<{
        id: string;
        full_name: string;
        email: string;
        role_key: string | null;
      }>(rows);
    },
    ["dev", "team-roster", orgId],
    { revalidate: 300 },
  )();
  return data.map((r) => ({
    userId: r.id,
    fullName: r.full_name,
    email: r.email,
    initials: r.full_name
      .split(/\s+/)
      .filter((p) => p && /[A-Za-z]/.test(p[0]))
      .map((p) => p[0])
      .join("")
      .slice(0, 2)
      .toUpperCase(),
    primaryRole: r.role_key,
  }));
}

export interface LatestAnomalyRow {
  outputCode: string;
  title: string;
  summary: string;
  createdAt: string;
}

// =============================================================================
// Sprint TASK-7-DATA-PART-3 — risk radar + site activity feed + portfolio KPIs.
// =============================================================================

export interface RiskRadarRow {
  riskId: string;
  riskCode: string;
  title: string;
  projectName: string | null;
  projectCode: string | null;
  category: string;
  probability: string;
  impact: string;
  riskScore: number;
  mitigationStatus: string;
  ownerName: string | null;
}

export async function getRiskRadar(limit = 5): Promise<RiskRadarRow[]> {
  const db = getDb();
  if (!db) return [];
  const orgId = await requireOrgId();
  const rows = await db.execute<{
    id: string;
    risk_code: string;
    title: string;
    project_name: string | null;
    project_code: string | null;
    category: string;
    probability: string;
    impact: string;
    risk_score: string;
    mitigation_status: string;
    owner_name: string | null;
  }>(sql`
    SELECT r.id::text             AS id,
           r.risk_code             AS risk_code,
           r.title                 AS title,
           p.name                  AS project_name,
           p.slug          AS project_code,
           r.category              AS category,
           r.probability           AS probability,
           r.impact                AS impact,
           r.risk_score::text      AS risk_score,
           r.mitigation_status     AS mitigation_status,
           u.full_name             AS owner_name
      FROM project_risks r
      LEFT JOIN projects p ON p.id = r.project_id
      LEFT JOIN app_users u ON u.id = r.owner_id
     WHERE r.organization_id = ${orgId}
       AND r.mitigation_status NOT IN ('closed_resolved','closed_realized')
     ORDER BY r.risk_score DESC NULLS LAST, r.identified_at DESC
     LIMIT ${limit}
  `);
  return (
    rowsOf<{
      id: string;
      risk_code: string;
      title: string;
      project_name: string | null;
      project_code: string | null;
      category: string;
      probability: string;
      impact: string;
      risk_score: string;
      mitigation_status: string;
      owner_name: string | null;
    }>(rows)
  ).map((r) => ({
    riskId: r.id,
    riskCode: r.risk_code,
    title: r.title.replace(/^\[DEMO2\] /, ""),
    projectName: r.project_name?.replace(/^\[DEMO\] /, "") ?? null,
    projectCode: r.project_code,
    category: r.category,
    probability: r.probability,
    impact: r.impact,
    riskScore: Number(r.risk_score || 0),
    mitigationStatus: r.mitigation_status,
    ownerName: r.owner_name,
  }));
}

export interface SiteActivityRow {
  source: "site_report";
  occurredAt: string;
  projectCode: string | null;
  summary: string;
  authorName: string | null;
  workersPresent: number;
}

export async function getSiteActivityFeed(limit = 6): Promise<SiteActivityRow[]> {
  const db = getDb();
  if (!db) return [];
  const orgId = await requireOrgId();
  const rows = await db.execute<{
    report_date: string;
    project_code: string | null;
    summary: string | null;
    reporter_name: string | null;
    workers: string;
  }>(sql`
    SELECT sr.report_date::text                AS report_date,
           p.slug                       AS project_code,
           sr.summary                           AS summary,
           u.full_name                          AS reporter_name,
           sr.total_workers_present::text       AS workers
      FROM site_reports sr
      LEFT JOIN projects p ON p.id = sr.project_id
      LEFT JOIN app_users u ON u.id = sr.reported_by
     WHERE sr.organization_id = ${orgId}
     ORDER BY sr.report_date DESC, sr.created_at DESC
     LIMIT ${limit}
  `);
  return (
    rowsOf<{
      report_date: string;
      project_code: string | null;
      summary: string | null;
      reporter_name: string | null;
      workers: string;
    }>(rows)
  ).map((r) => ({
    source: "site_report" as const,
    occurredAt: r.report_date,
    projectCode: r.project_code,
    summary: r.summary?.replace(/^\[DEMO2\] /, "") ?? "Site report filed",
    authorName: r.reporter_name,
    workersPresent: Number(r.workers || 0),
  }));
}

export interface PortfolioKpis {
  activeProjects: number;
  activeVillas: number;
  bookingsThisMonth: number;
  openRisks: number;
  openWorkPackages: number;
  recentSiteReports: number;
}

export async function getDevPortfolioKpis(): Promise<PortfolioKpis> {
  const db = getDb();
  if (!db) {
    return {
      activeProjects: 0,
      activeVillas: 0,
      bookingsThisMonth: 0,
      openRisks: 0,
      openWorkPackages: 0,
      recentSiteReports: 0,
    };
  }
  const orgId = await requireOrgId();
  const rows = await db.execute<{
    active_projects: string;
    active_villas: string;
    bookings_mtd: string;
    open_risks: string;
    open_wps: string;
    recent_reports: string;
  }>(sql`
    SELECT
      (SELECT COUNT(*)::text FROM projects
        WHERE organization_id = ${orgId}
          AND status IN ('active','planning','under_construction','managed')) AS active_projects,
      (SELECT COUNT(*)::text FROM villas v
         JOIN projects p ON p.id = v.project_id
        WHERE p.organization_id = ${orgId}
          AND v.status NOT IN ('archived','out_of_service')) AS active_villas,
      COALESCE((SELECT COUNT(*)::text FROM bookings b
         JOIN villas v ON v.id = b.villa_id
         JOIN projects p ON p.id = v.project_id
        WHERE p.organization_id = ${orgId}
          AND b.check_in >= date_trunc('month', CURRENT_DATE)::date
          AND b.status IN ('confirmed','checked_in','checked_out')), '0') AS bookings_mtd,
      (SELECT COUNT(*)::text FROM project_risks
        WHERE organization_id = ${orgId}
          AND mitigation_status NOT IN ('closed_resolved','closed_realized')) AS open_risks,
      (SELECT COUNT(*)::text FROM work_packages
        WHERE organization_id = ${orgId}
          AND status IN ('planned','ready_to_start','in_progress')) AS open_wps,
      (SELECT COUNT(*)::text FROM site_reports
        WHERE organization_id = ${orgId}
          AND report_date >= (CURRENT_DATE - INTERVAL '14 days')) AS recent_reports
  `);
  const r = rowsOf<{
    active_projects: string;
    active_villas: string;
    bookings_mtd: string;
    open_risks: string;
    open_wps: string;
    recent_reports: string;
  }>(rows)[0];
  return {
    activeProjects: Number(r?.active_projects ?? "0"),
    activeVillas: Number(r?.active_villas ?? "0"),
    bookingsThisMonth: Number(r?.bookings_mtd ?? "0"),
    openRisks: Number(r?.open_risks ?? "0"),
    openWorkPackages: Number(r?.open_wps ?? "0"),
    recentSiteReports: Number(r?.recent_reports ?? "0"),
  };
}

export async function getLatestQsAnomaly(): Promise<LatestAnomalyRow | null> {
  // SEC-2b — org scope for the raw SQL below.
  const orgId = await requireOrgId();
  const db = getDb();
  if (!db) return null;
  // agent_outputs is global (no org_id) — gate by agent_key only.
  const rows = await db.execute<{
    output_code: string;
    title: string;
    summary: string;
    created_at: string;
  }>(sql`
    SELECT output_code, title, summary, created_at::text
      FROM agent_outputs
     WHERE agent_outputs.organization_id = ${orgId} AND (agent_key = 'qs_cost_analyst')
     ORDER BY created_at DESC LIMIT 1
  `);
  const r = rowsOf<{
    output_code: string;
    title: string;
    summary: string;
    created_at: string;
  }>(rows)[0];
  return r
    ? {
        outputCode: r.output_code,
        title: r.title,
        summary: r.summary,
        createdAt: r.created_at,
      }
    : null;
}
