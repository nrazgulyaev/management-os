import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";

export interface SheetRevision {
  id: string;
  revisionLabel: string;
  revisionDate: string;
  status: string;
  documentId: string;
}
export interface SheetMarkup {
  id: string;
  revisionId: string;
  revisionLabel: string;
  page: number;
  kind: string;
  anchorX: number;
  anchorY: number;
  geometry: unknown;
  body: string | null;
  color: string;
  status: string;
  linkedEntityType: string | null;
  linkedEntityId: string | null;
  linkedLabel: string | null;
  createdBy: string | null;
  authorName: string | null;
  createdAt: string;
  resolvedAt: string | null;
}
export interface SheetData {
  drawing: { id: string; code: string; title: string; projectId: string; projectSlug: string; projectName: string };
  revisions: SheetRevision[];
  markups: SheetMarkup[];
}

/**
 * Everything the sheet viewer needs, org-scoped: the drawing (by code) must
 * belong to the org AND its project to the org; markups are filtered by org.
 */
export async function getSheetData(organizationId: string, code: string): Promise<SheetData | null> {
  const db = getDb();
  if (!db) return null;
  const [d] = rowsOf<{ id: string; code: string; title: string; project_id: string; slug: string; pname: string }>(
    await db.execute(sql`
      select d.id, d.drawing_code as code, d.title, d.project_id, p.slug, p.name as pname
      from drawings d join projects p on p.id = d.project_id
      where d.drawing_code = ${code} and d.organization_id = ${organizationId} and p.organization_id = ${organizationId}
      limit 1`),
  );
  if (!d) return null;
  const revs = rowsOf<{ id: string; revision_label: string; revision_date: string; status: string; document_id: string }>(
    await db.execute(sql`
      select id, revision_label, revision_date::text as revision_date, status, document_id
      from drawing_revisions
      where drawing_id = ${d.id} and organization_id = ${organizationId}
      order by revision_date desc, created_at desc`),
  );
  const ms = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      select m.id, m.revision_id, r.revision_label, m.page, m.kind, m.anchor_x, m.anchor_y, m.geometry, m.body, m.color, m.status,
             m.linked_entity_type, m.linked_entity_id, m.created_by, u.full_name as author_name,
             m.created_at::text as created_at, m.resolved_at::text as resolved_at,
             rf.ref as rfi_ref
      from drawing_markups m
      join drawing_revisions r on r.id = m.revision_id and r.organization_id = ${organizationId}
      left join app_users u on u.id = m.created_by
      left join rfis rf on m.linked_entity_type = 'rfi' and rf.id = m.linked_entity_id and rf.organization_id = ${organizationId}
      where m.drawing_id = ${d.id} and m.organization_id = ${organizationId}
      order by m.created_at asc`),
  );
  return {
    drawing: { id: d.id, code: d.code, title: d.title, projectId: d.project_id, projectSlug: d.slug, projectName: d.pname },
    revisions: revs.map((r) => ({ id: r.id, revisionLabel: r.revision_label, revisionDate: r.revision_date, status: r.status, documentId: r.document_id })),
    markups: ms.map((m) => ({
      id: m.id as string,
      revisionId: m.revision_id as string,
      revisionLabel: m.revision_label as string,
      page: Number(m.page),
      kind: m.kind as string,
      anchorX: Number(m.anchor_x),
      anchorY: Number(m.anchor_y),
      geometry: m.geometry,
      body: (m.body as string | null) ?? null,
      color: m.color as string,
      status: m.status as string,
      linkedEntityType: (m.linked_entity_type as string | null) ?? null,
      linkedEntityId: (m.linked_entity_id as string | null) ?? null,
      linkedLabel: (m.rfi_ref as string | null) ?? null,
      createdBy: (m.created_by as string | null) ?? null,
      authorName: (m.author_name as string | null) ?? null,
      createdAt: m.created_at as string,
      resolvedAt: (m.resolved_at as string | null) ?? null,
    })),
  };
}

export interface ScopedMarkup {
  id: string;
  organizationId: string;
  projectId: string;
  drawingId: string;
  revisionId: string;
  page: number;
  kind: string;
  anchorX: number;
  anchorY: number;
  body: string | null;
  createdBy: string | null;
  status: string;
  drawingCode: string;
  drawingTitle: string;
  revisionLabel: string;
  projectSlug: string;
}

/** Load a markup only if the whole chain (markup, drawing, project) is in the org. */
export async function loadMarkupScoped(organizationId: string, id: string): Promise<ScopedMarkup | null> {
  const db = getDb();
  if (!db) return null;
  const [m] = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      select m.id, m.organization_id, m.project_id, m.drawing_id, m.revision_id, m.page, m.kind, m.anchor_x, m.anchor_y, m.body,
             m.created_by, m.status, d.drawing_code, d.title as drawing_title, r.revision_label, p.slug
      from drawing_markups m
      join drawings d on d.id = m.drawing_id and d.organization_id = ${organizationId}
      join drawing_revisions r on r.id = m.revision_id and r.organization_id = ${organizationId}
      join projects p on p.id = d.project_id and p.organization_id = ${organizationId}
      where m.id = ${id} and m.organization_id = ${organizationId}
      limit 1`),
  );
  if (!m) return null;
  return {
    id: m.id as string, organizationId: m.organization_id as string, projectId: m.project_id as string,
    drawingId: m.drawing_id as string, revisionId: m.revision_id as string, page: Number(m.page), kind: m.kind as string,
    anchorX: Number(m.anchor_x), anchorY: Number(m.anchor_y), body: (m.body as string | null) ?? null,
    createdBy: (m.created_by as string | null) ?? null, status: m.status as string,
    drawingCode: m.drawing_code as string, drawingTitle: m.drawing_title as string,
    revisionLabel: m.revision_label as string, projectSlug: m.slug as string,
  };
}

/** Resolve a revision (must be in org via drawing → project) for a write. */
export async function loadRevisionScoped(organizationId: string, revisionId: string) {
  const db = getDb();
  if (!db) return null;
  const [r] = rowsOf<{ id: string; drawing_id: string; project_id: string; code: string }>(
    await db.execute(sql`
      select r.id, r.drawing_id, d.project_id, d.drawing_code as code
      from drawing_revisions r
      join drawings d on d.id = r.drawing_id and d.organization_id = ${organizationId}
      join projects p on p.id = d.project_id and p.organization_id = ${organizationId}
      where r.id = ${revisionId} and r.organization_id = ${organizationId}
      limit 1`),
  );
  return r ? { id: r.id, drawingId: r.drawing_id, projectId: r.project_id, drawingCode: r.code } : null;
}

export async function rfiInProject(organizationId: string, rfiId: string, projectId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const rows = rowsOf<{ id: string }>(
    await db.execute(sql`select id from rfis where id = ${rfiId} and organization_id = ${organizationId} and project_id = ${projectId} limit 1`),
  );
  return rows.length > 0;
}
