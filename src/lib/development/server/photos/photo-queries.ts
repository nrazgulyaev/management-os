import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { DEV_PHOTO_BUCKET } from "@/lib/development/photos/photo-pure";

export interface InboxPhoto {
  id: string;
  projectId: string;
  projectName: string;
  unitName: string | null;
  location: string | null;
  caption: string | null;
  takenAt: string | null;
  createdAt: string;
  url: string | null;
  uploaderName: string | null;
}
export interface AttachOptions {
  reports: Array<{ id: string; projectId: string; label: string }>;
  punchItems: Array<{ id: string; projectId: string; label: string }>;
}

export async function listProjectOptions(orgId: string) {
  const db = getDb();
  if (!db) return [];
  return rowsOf<{ id: string; name: string }>(
    await db.execute(sql`SELECT id, name FROM projects WHERE organization_id = ${orgId} ORDER BY name LIMIT 200`),
  );
}

export async function listUnitOptions(orgId: string) {
  const db = getDb();
  if (!db) return [];
  return rowsOf<{ id: string; project_id: string; name: string }>(
    await db.execute(sql`SELECT v.id, v.project_id, COALESCE(v.unit_code, v.name) AS name
                           FROM villas v JOIN projects p ON p.id = v.project_id AND p.organization_id = ${orgId}
                          ORDER BY v.unit_code NULLS LAST, v.name LIMIT 1000`),
  ).map((r) => ({ id: r.id, projectId: r.project_id, name: r.name }));
}

export async function listInboxPhotos(orgId: string, limit = 60): Promise<InboxPhoto[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{
    id: string; project_id: string; project_name: string; unit_name: string | null; location: string | null; caption: string | null;
    taken_at: string | null; created_at: string; storage_path: string; uploader: string | null;
  }>(
    await db.execute(sql`
      SELECT u.id, u.project_id, p.name AS project_name, COALESCE(v.unit_code, v.name) AS unit_name, u.location, u.caption,
             u.taken_at, u.created_at, u.storage_path, au.full_name AS uploader
        FROM dev_photo_uploads u
        JOIN projects p ON p.id = u.project_id AND p.organization_id = ${orgId}
        LEFT JOIN villas v ON v.id = u.villa_id
        LEFT JOIN app_users au ON au.id = u.uploaded_by
       WHERE u.organization_id = ${orgId} AND u.target_kind = 'inbox' AND u.inbox_status = 'open' AND u.upload_status = 'uploaded'
       ORDER BY u.created_at DESC LIMIT ${limit}`),
  );
  const admin = getSupabaseAdmin();
  return Promise.all(
    rows.map(async (r) => {
      let url: string | null = null;
      if (admin) {
        const { data } = await admin.storage.from(DEV_PHOTO_BUCKET).createSignedUrl(r.storage_path, 1800);
        url = data?.signedUrl ?? null;
      }
      return {
        id: r.id, projectId: r.project_id, projectName: r.project_name, unitName: r.unit_name, location: r.location, caption: r.caption,
        takenAt: r.taken_at ? new Date(r.taken_at).toISOString() : null, createdAt: new Date(r.created_at).toISOString(), url, uploaderName: r.uploader,
      };
    }),
  );
}

export async function listAttachOptions(orgId: string): Promise<AttachOptions> {
  const db = getDb();
  if (!db) return { reports: [], punchItems: [] };
  const [reports, punch] = await Promise.all([
    db.execute(sql`SELECT sr.id, sr.project_id, sr.report_date::text AS d, p.name
                     FROM site_reports sr JOIN projects p ON p.id = sr.project_id AND p.organization_id = ${orgId}
                    WHERE sr.organization_id = ${orgId} AND sr.status IN ('draft','submitted')
                    ORDER BY sr.report_date DESC LIMIT 300`),
    db.execute(sql`SELECT id, project_id, code, description FROM punch_items
                    WHERE organization_id = ${orgId} AND status <> 'closed' ORDER BY created_at DESC LIMIT 300`),
  ]);
  return {
    reports: rowsOf<{ id: string; project_id: string; d: string; name: string }>(reports).map((r) => ({ id: r.id, projectId: r.project_id, label: `${r.name} · ${r.d}` })),
    punchItems: rowsOf<{ id: string; project_id: string; code: string; description: string }>(punch).map((r) => ({ id: r.id, projectId: r.project_id, label: `${r.code} · ${r.description.slice(0, 50)}` })),
  };
}
