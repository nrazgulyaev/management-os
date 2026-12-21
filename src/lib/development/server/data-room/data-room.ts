import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { grantStatus, summarizeViews, type GrantStatus } from "@/lib/development/data-room/data-room-pure";

/** GP-side data room reads. Every query filters by the caller's organization. */

const d = (x: string | Date | null): Date | null => (x ? new Date(x) : null);

export interface RoomListRow {
  id: string; name: string; projectId: string; projectName: string | null; status: string;
  docCount: number; grantCount: number; lastViewAt: Date | null;
}

export async function listRooms(organizationId: string): Promise<RoomListRow[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{ id: string; name: string; project_id: string; project_name: string | null; status: string; doc_count: number; grant_count: number; last_view: string | null }>(await db.execute(sql`
    SELECT r.id, r.name, r.project_id, p.name AS project_name, r.status,
           (SELECT count(*)::int FROM data_room_documents l WHERE l.room_id = r.id AND l.organization_id = r.organization_id) AS doc_count,
           (SELECT count(*)::int FROM data_room_grants g WHERE g.room_id = r.id AND g.organization_id = r.organization_id AND g.revoked_at IS NULL) AS grant_count,
           (SELECT max(v.created_at) FROM data_room_views v WHERE v.room_id = r.id AND v.organization_id = r.organization_id) AS last_view
      FROM data_rooms r
      LEFT JOIN projects p ON p.id = r.project_id AND p.organization_id = r.organization_id
     WHERE r.organization_id = ${organizationId}
     ORDER BY r.status, r.created_at DESC`));
  return rows.map((r) => ({
    id: r.id, name: r.name, projectId: r.project_id, projectName: r.project_name, status: r.status,
    docCount: r.doc_count, grantCount: r.grant_count, lastViewAt: d(r.last_view),
  }));
}

export interface RoomDetail {
  id: string; name: string; description: string | null; projectId: string; projectName: string | null;
  ndaRequired: boolean; ndaText: string; watermark: boolean; status: string;
  folders: Array<{ id: string; name: string }>;
  documents: Array<{ linkId: string; documentId: string; title: string; fileName: string | null; sizeBytes: number | null; folderId: string | null; opens: number; downloads: number; viewers: number; lastAt: Date | null }>;
  grants: Array<{
    id: string; label: string; kind: "investor" | "prospect"; status: GrantStatus; expiresAt: Date | null; createdAt: Date;
    ndaAcceptedAt: Date | null; ndaSignedName: string | null; opens: number; downloads: number; lastAt: Date | null; notOpenedYet: boolean;
  }>;
  recentViews: Array<{ id: string; at: Date; viewer: string; action: string; documentTitle: string | null; ip: string | null; userAgent: string | null }>;
}

export async function getRoomDetail(organizationId: string, roomId: string): Promise<RoomDetail | null> {
  const db = getDb();
  if (!db) return null;
  const [room] = rowsOf<{ id: string; name: string; description: string | null; project_id: string; project_name: string | null; nda_required: boolean; nda_text: string; watermark: boolean; status: string }>(await db.execute(sql`
    SELECT r.id, r.name, r.description, r.project_id, p.name AS project_name, r.nda_required, r.nda_text, r.watermark, r.status
      FROM data_rooms r LEFT JOIN projects p ON p.id = r.project_id AND p.organization_id = r.organization_id
     WHERE r.id = ${roomId} AND r.organization_id = ${organizationId}`));
  if (!room) return null;
  const [folders, docs, grants, views] = await Promise.all([
    db.execute(sql`SELECT id, name FROM data_room_folders WHERE room_id = ${roomId} AND organization_id = ${organizationId} ORDER BY sort_order, name`),
    db.execute(sql`
      SELECT l.id AS link_id, doc.id AS document_id, doc.title, doc.file_name, doc.size_bytes, l.folder_id
        FROM data_room_documents l JOIN documents doc ON doc.id = l.document_id AND doc.organization_id = l.organization_id
       WHERE l.room_id = ${roomId} AND l.organization_id = ${organizationId} ORDER BY doc.title`),
    db.execute(sql`
      SELECT id, label, investor_id, expires_at, revoked_at, created_at, nda_accepted_at, nda_signed_name
        FROM data_room_grants WHERE room_id = ${roomId} AND organization_id = ${organizationId} ORDER BY revoked_at IS NULL DESC, created_at DESC`),
    db.execute(sql`
      SELECT v.id, v.grant_id, v.document_id, v.action, v.viewer_label, v.ip, v.user_agent, v.created_at, doc.title
        FROM data_room_views v LEFT JOIN documents doc ON doc.id = v.document_id AND doc.organization_id = v.organization_id
       WHERE v.room_id = ${roomId} AND v.organization_id = ${organizationId} ORDER BY v.created_at DESC LIMIT 2000`),
  ]);
  const now = new Date();
  const grantRows = rowsOf<{ id: string; label: string; investor_id: string | null; expires_at: string | null; revoked_at: string | null; created_at: string; nda_accepted_at: string | null; nda_signed_name: string | null }>(grants)
    .map((g) => ({ ...g, status: grantStatus({ revokedAt: d(g.revoked_at), expiresAt: d(g.expires_at), roomStatus: room.status }, now) }));
  const viewRows = rowsOf<{ id: string; grant_id: string; document_id: string | null; action: string; viewer_label: string; ip: string | null; user_agent: string | null; created_at: string; title: string | null }>(views);
  const summary = summarizeViews(
    viewRows.map((v) => ({ grantId: v.grant_id, documentId: v.document_id, action: v.action, createdAt: new Date(v.created_at) })),
    grantRows.map((g) => ({ id: g.id, status: g.status })),
  );
  const docStat = new Map(summary.docs.map((s) => [s.documentId, s]));
  const viewerStat = new Map(summary.viewers.map((s) => [s.grantId, s]));
  return {
    id: room.id, name: room.name, description: room.description, projectId: room.project_id, projectName: room.project_name,
    ndaRequired: room.nda_required, ndaText: room.nda_text, watermark: room.watermark, status: room.status,
    folders: rowsOf<{ id: string; name: string }>(folders),
    documents: rowsOf<{ link_id: string; document_id: string; title: string; file_name: string | null; size_bytes: number | null; folder_id: string | null }>(docs).map((x) => {
      const s = docStat.get(x.document_id);
      return { linkId: x.link_id, documentId: x.document_id, title: x.title, fileName: x.file_name, sizeBytes: x.size_bytes, folderId: x.folder_id, opens: s?.opens ?? 0, downloads: s?.downloads ?? 0, viewers: s?.viewers ?? 0, lastAt: s?.lastAt ?? null };
    }),
    grants: grantRows.map((g) => {
      const s = viewerStat.get(g.id);
      return {
        id: g.id, label: g.label, kind: g.investor_id ? "investor" as const : "prospect" as const, status: g.status,
        expiresAt: d(g.expires_at), createdAt: new Date(g.created_at), ndaAcceptedAt: d(g.nda_accepted_at), ndaSignedName: g.nda_signed_name,
        opens: s?.opens ?? 0, downloads: s?.downloads ?? 0, lastAt: s?.lastAt ?? null, notOpenedYet: summary.notOpenedYet.includes(g.id),
      };
    }),
    recentViews: viewRows.slice(0, 100).map((v) => ({ id: v.id, at: new Date(v.created_at), viewer: v.viewer_label, action: v.action, documentTitle: v.title, ip: v.ip, userAgent: v.user_agent })),
  };
}

export interface RoomPickers {
  projects: Array<{ id: string; name: string }>;
  investors: Array<{ id: string; name: string }>;
  prospects: Array<{ id: string; name: string; projectName: string | null }>;
  documents: Array<{ id: string; title: string; documentType: string }>;
}

export async function getRoomPickers(organizationId: string): Promise<RoomPickers> {
  const db = getDb();
  if (!db) return { projects: [], investors: [], prospects: [], documents: [] };
  const [p, i, pr, dc] = await Promise.all([
    db.execute(sql`SELECT id, name FROM projects WHERE organization_id = ${organizationId} ORDER BY name`),
    db.execute(sql`SELECT id, legal_name AS name FROM investors WHERE organization_id = ${organizationId} ORDER BY legal_name`),
    db.execute(sql`SELECT cp.id, cp.prospect_name AS name, pj.name AS project_name FROM capital_raise_prospects cp LEFT JOIN projects pj ON pj.id = cp.project_id AND pj.organization_id = cp.organization_id
                    WHERE cp.organization_id = ${organizationId} AND cp.stage <> 'declined' ORDER BY cp.prospect_name`),
    db.execute(sql`SELECT id, title, document_type FROM documents WHERE organization_id = ${organizationId} AND status = 'active' AND storage_path IS NOT NULL AND storage_path <> ''
                    AND document_type NOT IN ('kyc') ORDER BY created_at DESC LIMIT 300`),
  ]);
  return {
    projects: rowsOf<{ id: string; name: string }>(p),
    investors: rowsOf<{ id: string; name: string }>(i),
    prospects: rowsOf<{ id: string; name: string; project_name: string | null }>(pr).map((x) => ({ id: x.id, name: x.name, projectName: x.project_name })),
    documents: rowsOf<{ id: string; title: string; document_type: string }>(dc).map((x) => ({ id: x.id, title: x.title, documentType: x.document_type })),
  };
}
