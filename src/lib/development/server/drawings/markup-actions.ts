"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { RFI_DISCIPLINES } from "@/features/development/rfi/rfi-routing";
import { composeRfi } from "@/lib/development/server/rfis/rfi-actions";
import {
  LINK_TYPES,
  MARKUP_KINDS,
  anchorOf,
  buildRfiQuestion,
  colorForUser,
  normalizeGeometry,
  projectCodeFromSlug,
} from "@/lib/development/drawings/markup-pure";
import { loadMarkupScoped, loadRevisionScoped, rfiInProject } from "./markup-queries";
import { userFacing } from "@/lib/errors/user-error-pure";

type R = { ok: boolean; error?: string; id?: string };
const fail = (error: string): R => ({ ok: false, error });
const uuid = z.string().uuid();

function refresh(code: string) {
  revalidatePath(`/development-os/drawings/${encodeURIComponent(code)}`);
  revalidatePath(`/development-os/drawings/${encodeURIComponent(code)}/sheet`);
}

const createSchema = z.object({
  revisionId: uuid,
  page: z.number().int().min(1).max(500).default(1),
  kind: z.enum(MARKUP_KINDS),
  geometry: z.unknown(),
  body: z.string().trim().max(2000).nullish(),
});

export async function createMarkupAction(input: z.input<typeof createSchema>): Promise<R> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const p = createSchema.safeParse(input);
  if (!p.success) return fail("Invalid markup");
  const geo = normalizeGeometry(p.data.kind, p.data.geometry);
  if (!geo) return fail("Invalid geometry");
  const needsText = p.data.kind === "text";
  if (needsText && !p.data.body) return fail("Text markup needs text");
  const rev = await loadRevisionScoped(organizationId, p.data.revisionId);
  if (!rev) return fail("Revision not found");
  const db = getDb();
  if (!db) return fail("Database not configured");
  const actor = ctx.appUser?.id ?? null;
  const a = anchorOf(geo);
  const [row] = rowsOf<{ id: string }>(
    await db.execute(sql`
      insert into drawing_markups (organization_id, project_id, drawing_id, revision_id, page, kind, anchor_x, anchor_y, geometry, body, color, created_by)
      values (${organizationId}, ${rev.projectId}, ${rev.drawingId}, ${rev.id}, ${p.data.page}, ${p.data.kind}, ${a.x}, ${a.y},
              ${JSON.stringify(geo)}::jsonb, ${p.data.body ?? null}, ${colorForUser(actor)}, ${actor})
      returning id`),
  );
  await recordAuditEvent({
    organizationId, actorUserId: actor, action: "drawing_markup.create", entityType: "drawing_markup", entityId: row.id,
    metadata: { drawingId: rev.drawingId, revisionId: rev.id, kind: p.data.kind, page: p.data.page },
  });
  refresh(rev.drawingCode);
  return { ok: true, id: row.id };
});
}

export async function setMarkupStatusAction(input: { id: string; status: "open" | "resolved" }): Promise<R> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const p = z.object({ id: uuid, status: z.enum(["open", "resolved"]) }).safeParse(input);
  if (!p.success) return fail("Invalid input");
  const m = await loadMarkupScoped(organizationId, p.data.id);
  if (!m) return fail("Markup not found");
  const db = getDb()!;
  const actor = ctx.appUser?.id ?? null;
  const resolved = p.data.status === "resolved";
  await db.execute(sql`
    update drawing_markups set status = ${p.data.status}, resolved_by = ${resolved ? actor : null},
      resolved_at = ${resolved ? sql`now()` : null}, updated_at = now()
    where id = ${m.id} and organization_id = ${organizationId}`);
  await recordAuditEvent({
    organizationId, actorUserId: actor, action: resolved ? "drawing_markup.resolve" : "drawing_markup.reopen",
    entityType: "drawing_markup", entityId: m.id, metadata: { drawingId: m.drawingId },
  });
  refresh(m.drawingCode);
  return { ok: true, id: m.id };
});
}

export async function updateMarkupBodyAction(input: { id: string; body: string }): Promise<R> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const p = z.object({ id: uuid, body: z.string().trim().max(2000) }).safeParse(input);
  if (!p.success) return fail("Invalid input");
  const m = await loadMarkupScoped(organizationId, p.data.id);
  if (!m) return fail("Markup not found");
  if (m.kind === "text" && !p.data.body) return fail("Text markup needs text");
  const db = getDb()!;
  await db.execute(sql`update drawing_markups set body = ${p.data.body || null}, updated_at = now() where id = ${m.id} and organization_id = ${organizationId}`);
  await recordAuditEvent({ organizationId, actorUserId: ctx.appUser?.id ?? null, action: "drawing_markup.edit", entityType: "drawing_markup", entityId: m.id, metadata: { drawingId: m.drawingId } });
  refresh(m.drawingCode);
  return { ok: true, id: m.id };
});
}

/** Only the author can delete a markup. */
export async function deleteMarkupAction(input: { id: string }): Promise<R> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const p = z.object({ id: uuid }).safeParse(input);
  if (!p.success) return fail("Invalid input");
  const m = await loadMarkupScoped(organizationId, p.data.id);
  if (!m) return fail("Markup not found");
  const actor = ctx.appUser?.id ?? null;
  if (!actor || m.createdBy !== actor) return fail("Only the author can delete a markup");
  const db = getDb()!;
  await db.execute(sql`delete from drawing_markups where id = ${m.id} and organization_id = ${organizationId}`);
  await recordAuditEvent({ organizationId, actorUserId: actor, action: "drawing_markup.delete", entityType: "drawing_markup", entityId: m.id, metadata: { drawingId: m.drawingId, kind: m.kind } });
  refresh(m.drawingCode);
  return { ok: true };
});
}

/**
 * Generic link (rfi now; punch_item later). RFIs are verified to belong to the
 * same org + project; punch items are stored as an opaque id (that table lives
 * on another branch) and are not resolved in the UI until it exists.
 */
export async function linkMarkupAction(input: { id: string; entityType: string; entityId: string }): Promise<R> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const p = z.object({ id: uuid, entityType: z.enum(LINK_TYPES), entityId: uuid }).safeParse(input);
  if (!p.success) return fail("Invalid input");
  const m = await loadMarkupScoped(organizationId, p.data.id);
  if (!m) return fail("Markup not found");
  if (p.data.entityType === "rfi" && !(await rfiInProject(organizationId, p.data.entityId, m.projectId))) return fail("RFI not found in this project");
  const db = getDb()!;
  await db.execute(sql`update drawing_markups set linked_entity_type = ${p.data.entityType}, linked_entity_id = ${p.data.entityId}, updated_at = now() where id = ${m.id} and organization_id = ${organizationId}`);
  await recordAuditEvent({ organizationId, actorUserId: ctx.appUser?.id ?? null, action: "drawing_markup.link", entityType: "drawing_markup", entityId: m.id, metadata: { linkedType: p.data.entityType, linkedId: p.data.entityId } });
  refresh(m.drawingCode);
  return { ok: true, id: m.id };
});
}

const rfiSchema = z.object({
  id: uuid,
  discipline: z.enum(RFI_DISCIPLINES as unknown as [string, ...string[]]),
  priority: z.enum(["low", "medium", "high", "critical"]).default("medium"),
  question: z.string().trim().min(3).max(4000).optional(),
});

/** Raises an RFI through the existing composeRfi action, prefilled with the drawing ref, and links the markup to it. */
export async function raiseRfiFromMarkupAction(input: z.input<typeof rfiSchema>): Promise<R & { ref?: string }> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const p = rfiSchema.safeParse(input);
  if (!p.success) return fail("Invalid input");
  const m = await loadMarkupScoped(organizationId, p.data.id);
  if (!m) return fail("Markup not found");
  if (m.status === "resolved") return fail("Reopen the markup first");
  const db = getDb()!;
  const already = rowsOf<{ t: string | null }>(await db.execute(sql`select linked_entity_type as t from drawing_markups where id = ${m.id} and organization_id = ${organizationId}`))[0];
  if (already?.t === "rfi") return fail("This markup already has an RFI");
  const question = p.data.question ?? buildRfiQuestion({
    drawingCode: m.drawingCode, drawingTitle: m.drawingTitle, revisionLabel: m.revisionLabel, page: m.page, body: m.body, at: { x: m.anchorX, y: m.anchorY },
  });
  // projectId comes from the org-verified markup, never from the client.
  const rfi = await composeRfi({
    projectId: m.projectId, projectCode: projectCodeFromSlug(m.projectSlug), projectSlug: m.projectSlug,
    question, discipline: p.data.discipline, priority: p.data.priority,
  });
  await db.execute(sql`update drawing_markups set linked_entity_type = 'rfi', linked_entity_id = ${rfi.id}, kind = case when kind in ('comment','issue') then 'rfi' else kind end, updated_at = now() where id = ${m.id} and organization_id = ${organizationId}`);
  await recordAuditEvent({ organizationId, actorUserId: ctx.appUser?.id ?? null, action: "drawing_markup.raise_rfi", entityType: "drawing_markup", entityId: m.id, metadata: { rfiId: rfi.id, ref: rfi.ref } });
  refresh(m.drawingCode);
  return { ok: true, id: rfi.id, ref: rfi.ref };
});
}
