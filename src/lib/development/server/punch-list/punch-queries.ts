import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { summarizeGate, type GateSummary } from "@/lib/development/punch-list/punch-pure";

/** Reads for the punch list. Every query is filtered by organization_id. */

export interface PunchFilters {
  id?: string;
  projectId?: string;
  villaId?: string;
  status?: string;
  trade?: string;
  vendorId?: string;
  overdue?: boolean;
}

export interface PunchRow {
  id: string;
  code: string;
  project_id: string;
  project_name: string;
  villa_id: string | null;
  unit_label: string | null;
  location: string | null;
  trade: string;
  description: string;
  priority: string;
  status: string;
  vendor_id: string | null;
  vendor_name: string | null;
  assignee_user_id: string | null;
  assignee_name: string | null;
  due_date: string | null;
  rejection_reason: string | null;
  rejected_count: number;
  drawing_id: string | null;
  drawing_label: string | null;
  sheet_ref: string | null;
  created_at: string;
  closed_at: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ok = (v?: string) => (v && UUID.test(v) ? v : undefined);

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function listPunchItems(orgId: string, f: PunchFilters = {}, limit = 1000): Promise<PunchRow[]> {
  const db = getDb();
  if (!db) return [];
  const conds = [sql`pi.organization_id = ${orgId}`];
  if (ok(f.id)) conds.push(sql`pi.id = ${f.id}`);
  if (ok(f.projectId)) conds.push(sql`pi.project_id = ${f.projectId}`);
  if (ok(f.villaId)) conds.push(sql`pi.villa_id = ${f.villaId}`);
  if (f.status === "open_all") conds.push(sql`pi.status <> 'closed'`);
  else if (f.status) conds.push(sql`pi.status = ${f.status}`);
  if (f.trade) conds.push(sql`pi.trade = ${f.trade}`);
  if (ok(f.vendorId)) conds.push(sql`pi.vendor_id = ${f.vendorId}`);
  if (f.overdue) conds.push(sql`pi.status <> 'closed' AND pi.due_date < ${todayIso()}::date`);
  return rowsOf<PunchRow>(
    await db.execute(sql`
      SELECT pi.id, pi.code, pi.project_id, p.name AS project_name, pi.villa_id,
             CASE WHEN v.id IS NULL THEN NULL ELSE v.unit_code || COALESCE(' · ' || v.name, '') END AS unit_label,
             pi.location, pi.trade, pi.description, pi.priority, pi.status,
             pi.vendor_id, ve.legal_name AS vendor_name,
             pi.assignee_user_id, au.full_name AS assignee_name,
             pi.due_date::text AS due_date, pi.rejection_reason, pi.rejected_count,
             pi.drawing_id, d.drawing_number AS drawing_label, pi.sheet_ref,
             pi.created_at::text AS created_at, pi.closed_at::text AS closed_at
        FROM punch_items pi
        JOIN projects p ON p.id = pi.project_id AND p.organization_id = ${orgId}
        LEFT JOIN villas v ON v.id = pi.villa_id
        LEFT JOIN vendors ve ON ve.id = pi.vendor_id AND ve.organization_id = ${orgId}
        LEFT JOIN app_users au ON au.id = pi.assignee_user_id AND au.organization_id = ${orgId}
        LEFT JOIN drawings d ON d.id = pi.drawing_id AND d.organization_id = ${orgId}
       WHERE ${sql.join(conds, sql` AND `)}
       ORDER BY (pi.status = 'closed'), CASE pi.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                pi.due_date NULLS LAST, pi.created_at DESC
       LIMIT ${limit}`),
  );
}

export interface PunchCounts { total: number; open: number; in_progress: number; ready_for_review: number; closed: number; overdue: number }

export async function punchCounts(orgId: string, f: PunchFilters = {}): Promise<PunchCounts> {
  const db = getDb();
  const zero = { total: 0, open: 0, in_progress: 0, ready_for_review: 0, closed: 0, overdue: 0 };
  if (!db) return zero;
  const conds = [sql`organization_id = ${orgId}`];
  if (ok(f.projectId)) conds.push(sql`project_id = ${f.projectId}`);
  if (ok(f.villaId)) conds.push(sql`villa_id = ${f.villaId}`);
  const [r] = rowsOf<Record<string, number | string>>(
    await db.execute(sql`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE status = 'open')::int AS open,
             count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
             count(*) FILTER (WHERE status = 'ready_for_review')::int AS ready_for_review,
             count(*) FILTER (WHERE status = 'closed')::int AS closed,
             count(*) FILTER (WHERE status <> 'closed' AND due_date < ${todayIso()}::date)::int AS overdue
        FROM punch_items WHERE ${sql.join(conds, sql` AND `)}`),
  );
  return r ? ({ ...zero, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)])) } as PunchCounts) : zero;
}

export interface UnitPunchSummary { villa_id: string; unit_label: string; project_id: string; open: number; closed: number; overdue: number }

export async function unitSummaries(orgId: string, projectId?: string): Promise<UnitPunchSummary[]> {
  const db = getDb();
  if (!db) return [];
  const pid = ok(projectId);
  return rowsOf<UnitPunchSummary>(
    await db.execute(sql`
      SELECT pi.villa_id, v.unit_code || COALESCE(' · ' || v.name, '') AS unit_label, pi.project_id,
             count(*) FILTER (WHERE pi.status <> 'closed')::int AS open,
             count(*) FILTER (WHERE pi.status = 'closed')::int AS closed,
             count(*) FILTER (WHERE pi.status <> 'closed' AND pi.due_date < ${todayIso()}::date)::int AS overdue
        FROM punch_items pi
        JOIN projects p ON p.id = pi.project_id AND p.organization_id = ${orgId}
        JOIN villas v ON v.id = pi.villa_id
       WHERE pi.organization_id = ${orgId} AND pi.villa_id IS NOT NULL
         ${pid ? sql`AND pi.project_id = ${pid}` : sql``}
       GROUP BY pi.villa_id, v.unit_code, v.name, pi.project_id
       ORDER BY open DESC, v.unit_code`),
  );
}

export interface PunchOptions {
  projects: { id: string; name: string }[];
  villas: { id: string; project_id: string; label: string }[];
  vendors: { id: string; name: string }[];
  users: { id: string; name: string }[];
  drawings: { id: string; project_id: string; label: string }[];
}

export async function punchOptions(orgId: string): Promise<PunchOptions> {
  const db = getDb();
  if (!db) return { projects: [], villas: [], vendors: [], users: [], drawings: [] };
  const [projects, villas, vendors, users, drawings] = await Promise.all([
    db.execute(sql`SELECT id, name FROM projects WHERE organization_id = ${orgId} ORDER BY name LIMIT 500`),
    db.execute(sql`SELECT v.id, v.project_id, v.unit_code || COALESCE(' · ' || v.name, '') AS label
                     FROM villas v JOIN projects p ON p.id = v.project_id
                    WHERE p.organization_id = ${orgId} ORDER BY v.unit_code LIMIT 3000`),
    db.execute(sql`SELECT id, legal_name AS name FROM vendors WHERE organization_id = ${orgId} ORDER BY legal_name LIMIT 1000`),
    db.execute(sql`SELECT id, COALESCE(full_name, email) AS name FROM app_users WHERE organization_id = ${orgId} ORDER BY 2 LIMIT 500`),
    db.execute(sql`SELECT id, project_id, drawing_number || ' ' || title AS label FROM drawings
                    WHERE organization_id = ${orgId} AND is_archived = false ORDER BY drawing_number LIMIT 1000`),
  ]);
  return {
    projects: rowsOf<PunchOptions["projects"][number]>(projects),
    villas: rowsOf<PunchOptions["villas"][number]>(villas),
    vendors: rowsOf<PunchOptions["vendors"][number]>(vendors),
    users: rowsOf<PunchOptions["users"][number]>(users),
    drawings: rowsOf<PunchOptions["drawings"][number]>(drawings),
  };
}

export interface PunchPhoto { id: string; kind: string; caption: string | null; file_name: string | null; url: string | null; dry_run: boolean }

export async function getPunchItem(orgId: string, id: string): Promise<{ item: PunchRow; photos: PunchPhoto[] } | null> {
  if (!ok(id)) return null;
  const [item] = await listPunchItems(orgId, { id }, 1);
  if (!item) return null;
  const db = getDb()!;
  const ph = rowsOf<{ id: string; kind: string; caption: string | null; file_name: string | null; bucket: string | null; path: string | null }>(
    await db.execute(sql`
      SELECT f.id, f.kind, f.caption, d.file_name, d.storage_bucket AS bucket, d.storage_path AS path
        FROM punch_item_photos f JOIN documents d ON d.id = f.document_id
       WHERE f.punch_item_id = ${id} AND f.organization_id = ${orgId}
       ORDER BY f.uploaded_at`),
  );
  const admin = getSupabaseAdmin();
  const photos: PunchPhoto[] = [];
  for (const p of ph) {
    let url: string | null = null;
    if (admin && p.bucket && p.bucket !== "dry_run" && p.path) {
      const { data } = await admin.storage.from(p.bucket).createSignedUrl(p.path, 3600);
      url = data?.signedUrl ?? null;
    }
    photos.push({ id: p.id, kind: p.kind, caption: p.caption, file_name: p.file_name, url, dry_run: p.bucket === "dry_run" });
  }
  return { item, photos };
}

/** Handover gate: open snags for a unit, org-scoped through the unit's project. */
export async function openPunchForVilla(orgId: string, villaId: string): Promise<GateSummary> {
  const db = getDb();
  if (!db || !ok(villaId)) return summarizeGate([]);
  const rows = rowsOf<{ status: string; priority: string }>(
    await db.execute(sql`
      SELECT pi.status, pi.priority FROM punch_items pi
        JOIN projects p ON p.id = pi.project_id AND p.organization_id = ${orgId}
       WHERE pi.organization_id = ${orgId} AND pi.villa_id = ${villaId}`),
  );
  return summarizeGate(rows);
}
