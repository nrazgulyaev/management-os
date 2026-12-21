import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";

/** Inspections — org-scoped reads. Every query filters by organization_id. */

export interface TemplateRow {
  id: string; name: string; description: string | null; isDefault: boolean; itemCount: number;
}
export async function listTemplates(org: string): Promise<TemplateRow[]> {
  const db = getDb();
  if (!db) return [];
  return rowsOf<{ id: string; name: string; description: string | null; is_default: boolean; n: string }>(
    await db.execute(sql`
      SELECT t.id::text, t.name, t.description, t.is_default,
             (SELECT count(*) FROM inspection_template_items i WHERE i.template_id = t.id AND i.organization_id = ${org}::uuid)::text AS n
        FROM inspection_templates t
       WHERE t.organization_id = ${org}::uuid AND t.archived_at IS NULL
       ORDER BY t.is_default DESC, t.created_at`),
  ).map((r) => ({ id: r.id, name: r.name, description: r.description, isDefault: r.is_default, itemCount: Number(r.n) }));
}

export interface TemplateDetail extends TemplateRow {
  items: Array<{ area: string; label: string; severity: "minor" | "major" | "critical"; photoRequired: boolean }>;
}
export async function getTemplate(org: string, id: string): Promise<TemplateDetail | null> {
  const db = getDb();
  if (!db) return null;
  const t = rowsOf<{ id: string; name: string; description: string | null; is_default: boolean }>(
    await db.execute(sql`
      SELECT id::text, name, description, is_default FROM inspection_templates
       WHERE id = ${id}::uuid AND organization_id = ${org}::uuid AND archived_at IS NULL`),
  )[0];
  if (!t) return null;
  const items = rowsOf<{ area: string; label: string; severity: "minor" | "major" | "critical"; photo_required: boolean }>(
    await db.execute(sql`
      SELECT area, label, severity, photo_required FROM inspection_template_items
       WHERE template_id = ${id}::uuid AND organization_id = ${org}::uuid ORDER BY sort_order`),
  );
  return {
    id: t.id, name: t.name, description: t.description, isDefault: t.is_default, itemCount: items.length,
    items: items.map((i) => ({ area: i.area, label: i.label, severity: i.severity, photoRequired: i.photo_required })),
  };
}

export interface InspectionListRow {
  id: string; villaId: string; villaCode: string; kind: string; status: string; result: string | null;
  scorePct: number | null; itemsFailed: number; itemsTotal: number; inspectorName: string | null;
  startedAt: string; completedAt: string | null; templateName: string; turnoverId: string | null;
}
export async function listInspections(
  org: string,
  opts: { villaId?: string; status?: string; limit?: number } = {},
): Promise<InspectionListRow[]> {
  const db = getDb();
  if (!db) return [];
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 300);
  return rowsOf<Record<string, string | number | null>>(
    await db.execute(sql`
      SELECT n.id::text, n.villa_id::text, v.unit_code AS villa_code, n.kind, n.status, n.result, n.score_pct,
             n.items_failed, n.items_total, u.full_name AS inspector_name, n.started_at::text, n.completed_at::text,
             n.template_name, n.turnover_id::text
        FROM inspections n
        JOIN villas v ON v.id = n.villa_id
        LEFT JOIN app_users u ON u.id = n.inspector_user_id AND u.organization_id = ${org}::uuid
       WHERE n.organization_id = ${org}::uuid
         AND (${opts.villaId ?? null}::uuid IS NULL OR n.villa_id = ${opts.villaId ?? null}::uuid)
         AND (${opts.status ?? null}::text IS NULL OR n.status = ${opts.status ?? null}::text)
       ORDER BY n.started_at DESC LIMIT ${limit}`),
  ).map((r) => ({
    id: String(r.id), villaId: String(r.villa_id), villaCode: String(r.villa_code), kind: String(r.kind),
    status: String(r.status), result: (r.result as string) ?? null, scorePct: r.score_pct === null ? null : Number(r.score_pct),
    itemsFailed: Number(r.items_failed), itemsTotal: Number(r.items_total), inspectorName: (r.inspector_name as string) ?? null,
    startedAt: String(r.started_at), completedAt: (r.completed_at as string) ?? null,
    templateName: String(r.template_name), turnoverId: (r.turnover_id as string) ?? null,
  }));
}

export interface InspectionItemRow {
  id: string; area: string; label: string; severity: "minor" | "major" | "critical"; photoRequired: boolean;
  result: "pending" | "pass" | "fail" | "na"; note: string | null; hasPhoto: boolean;
  ticketId: string | null; damageId: string | null;
}
export interface InspectionDetail {
  id: string; villaId: string; villaCode: string; status: string; result: string | null; scorePct: number | null;
  templateName: string; kind: string; turnoverId: string | null; turnoverStatus: string | null; hasSourceBooking: boolean;
  startedAt: string; completedAt: string | null; inspectorName: string | null; notes: string | null; items: InspectionItemRow[];
}
export async function getInspection(org: string, id: string): Promise<InspectionDetail | null> {
  const db = getDb();
  if (!db) return null;
  const r = rowsOf<Record<string, string | number | boolean | null>>(
    await db.execute(sql`
      SELECT n.id::text, n.villa_id::text, v.unit_code, n.status, n.result, n.score_pct, n.template_name, n.kind,
             n.turnover_id::text, t.status AS turnover_status, (t.source_booking_id IS NOT NULL) AS has_booking,
             n.started_at::text, n.completed_at::text, u.full_name AS inspector_name, n.notes
        FROM inspections n JOIN villas v ON v.id = n.villa_id
        LEFT JOIN turnovers t ON t.id = n.turnover_id
        LEFT JOIN app_users u ON u.id = n.inspector_user_id AND u.organization_id = ${org}::uuid
       WHERE n.id = ${id}::uuid AND n.organization_id = ${org}::uuid`),
  )[0];
  if (!r) return null;
  const items = rowsOf<Record<string, string | boolean | null>>(
    await db.execute(sql`
      SELECT id::text, area, label, severity, photo_required, result, note, (photo_path IS NOT NULL) AS has_photo,
             maintenance_ticket_id::text AS ticket_id, damage_report_id::text AS damage_id
        FROM inspection_items WHERE inspection_id = ${id}::uuid AND organization_id = ${org}::uuid ORDER BY sort_order`),
  );
  return {
    id: String(r.id), villaId: String(r.villa_id), villaCode: String(r.unit_code), status: String(r.status),
    result: (r.result as string) ?? null, scorePct: r.score_pct === null ? null : Number(r.score_pct),
    templateName: String(r.template_name), kind: String(r.kind), turnoverId: (r.turnover_id as string) ?? null,
    turnoverStatus: (r.turnover_status as string) ?? null, hasSourceBooking: r.has_booking === true,
    startedAt: String(r.started_at), completedAt: (r.completed_at as string) ?? null,
    inspectorName: (r.inspector_name as string) ?? null, notes: (r.notes as string) ?? null,
    items: items.map((i) => ({
      id: String(i.id), area: String(i.area), label: String(i.label), severity: i.severity as InspectionItemRow["severity"],
      photoRequired: i.photo_required === true, result: i.result as InspectionItemRow["result"],
      note: (i.note as string) ?? null, hasPhoto: i.has_photo === true,
      ticketId: (i.ticket_id as string) ?? null, damageId: (i.damage_id as string) ?? null,
    })),
  };
}

export interface PassStat { key: string; label: string; inspections: number; passed: number; passRatePct: number | null; avgScorePct: number | null }
function rateRows(rows: Array<Record<string, string | null>>): PassStat[] {
  return rows.map((r) => {
    const n = Number(r.n), p = Number(r.p);
    return { key: String(r.k), label: String(r.label ?? "Unknown"), inspections: n, passed: p,
      passRatePct: n ? Math.round((p / n) * 100) : null, avgScorePct: r.avg === null ? null : Math.round(Number(r.avg)) };
  });
}
/** Pass rate over the last `days` days of completed inspections, per villa and per inspector. */
export async function passStats(org: string, days = 90): Promise<{ byVilla: PassStat[]; byInspector: PassStat[] }> {
  const db = getDb();
  if (!db) return { byVilla: [], byInspector: [] };
  const byVilla = rowsOf<Record<string, string | null>>(
    await db.execute(sql`
      SELECT n.villa_id::text AS k, v.unit_code AS label, count(*)::text AS n,
             count(*) FILTER (WHERE n.result = 'passed')::text AS p, avg(n.score_pct)::text AS avg
        FROM inspections n JOIN villas v ON v.id = n.villa_id
       WHERE n.organization_id = ${org}::uuid AND n.status = 'completed'
         AND n.completed_at >= now() - (${days}::int * interval '1 day')
       GROUP BY n.villa_id, v.unit_code ORDER BY min(n.score_pct) NULLS LAST LIMIT 50`),
  );
  const byInspector = rowsOf<Record<string, string | null>>(
    await db.execute(sql`
      SELECT coalesce(n.inspector_user_id::text, 'none') AS k, coalesce(u.full_name, 'Unknown') AS label, count(*)::text AS n,
             count(*) FILTER (WHERE n.result = 'passed')::text AS p, avg(n.score_pct)::text AS avg
        FROM inspections n
        LEFT JOIN app_users u ON u.id = n.inspector_user_id AND u.organization_id = ${org}::uuid
       WHERE n.organization_id = ${org}::uuid AND n.status = 'completed'
         AND n.completed_at >= now() - (${days}::int * interval '1 day')
       GROUP BY n.inspector_user_id, u.full_name ORDER BY count(*) DESC LIMIT 50`),
  );
  return { byVilla: rateRows(byVilla), byInspector: rateRows(byInspector) };
}

export interface AwaitingRow { turnoverId: string; villaId: string; villaCode: string; turnoverDate: string; openInspectionId: string | null }
/** Turnovers (last 3 days) sitting in the 'inspection' column. */
export async function awaitingInspection(org: string): Promise<AwaitingRow[]> {
  const db = getDb();
  if (!db) return [];
  return rowsOf<{ tid: string; vid: string; code: string; d: string; oi: string | null }>(
    await db.execute(sql`
      SELECT t.id::text AS tid, v.id::text AS vid, v.unit_code AS code, t.turnover_date::text AS d,
             (SELECT n.id::text FROM inspections n WHERE n.turnover_id = t.id AND n.organization_id = ${org}::uuid
                 AND n.status = 'in_progress' LIMIT 1) AS oi
        FROM turnovers t JOIN villas v ON v.id = t.villa_id JOIN projects p ON p.id = v.project_id
       WHERE p.organization_id = ${org}::uuid AND t.status = 'inspection'
         AND t.turnover_date >= (current_date - 3)
       ORDER BY t.turnover_date DESC, v.unit_code LIMIT 100`),
  ).map((r) => ({ turnoverId: r.tid, villaId: r.vid, villaCode: r.code, turnoverDate: r.d, openInspectionId: r.oi }));
}

export async function orgVillaOptions(org: string): Promise<Array<{ id: string; label: string }>> {
  const db = getDb();
  if (!db) return [];
  return rowsOf<{ id: string; unit_code: string }>(
    await db.execute(sql`
      SELECT v.id::text, v.unit_code FROM villas v JOIN projects p ON p.id = v.project_id
       WHERE p.organization_id = ${org}::uuid ORDER BY v.unit_code LIMIT 500`),
  ).map((v) => ({ id: v.id, label: v.unit_code }));
}
