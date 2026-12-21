"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { recordAuditEvent } from "@/features/audit/services";
import { getDb } from "@/lib/db/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { validateTemplateItems } from "./inspection-pure";
import * as svc from "./inspection-service";

/**
 * Inspection server actions = public RPCs. Org comes ONLY from requireOrgId(),
 * actor from the session; every client id is re-verified in inspection-service.
 * Running/raising: operations.write (field staff). Templates + cancel: operations.assign (managers).
 */

type R<T = object> = svc.Res<T>;
const uuid = z.string().uuid();
const BUCKET = "task-attachments";
const MAX_PHOTO = 10 * 1024 * 1024;
const MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/heic"]);

async function ctx(permission: string) {
  await requirePermission(permission);
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  return { organizationId, actor: me?.id ?? null };
}
function refresh(id?: string) {
  revalidatePath("/dashboard/operations/inspections");
  revalidatePath("/dashboard/operations/turnovers");
  if (id) revalidatePath(`/dashboard/operations/inspections/${id}`);
}

const templateSchema = z.object({
  id: uuid.optional(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().nullable(),
  isDefault: z.boolean().optional(),
  items: z.unknown(),
});

export async function saveInspectionTemplateAction(input: z.input<typeof templateSchema>): Promise<R<{ id: string }>> {
  const { organizationId, actor } = await ctx("operations.assign");
  const p = templateSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Check the template name." };
  const v = validateTemplateItems(p.data.items);
  if (!v.ok) return { ok: false, error: v.error };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const body = { name: p.data.name, description: p.data.description || null, items: v.items, isDefault: p.data.isDefault === true };
  let id = p.data.id;
  if (id) {
    if (!(await svc.updateTemplate(db, organizationId, id, body))) return { ok: false, error: "Template not found." };
  } else {
    id = await svc.createTemplate(db, organizationId, actor, body);
  }
  await recordAuditEvent({ organizationId, actorUserId: actor, action: p.data.id ? "inspection.template.update" : "inspection.template.create", entityType: "inspection_template", entityId: id, metadata: { name: body.name, items: v.items.length } });
  refresh();
  return { ok: true, id };
}

export async function seedDefaultInspectionTemplateAction(): Promise<R<{ id: string }>> {
  const { organizationId, actor } = await ctx("operations.assign");
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const id = await svc.ensureDefaultTemplate(db, organizationId, actor);
  refresh();
  return { ok: true, id };
}

export async function archiveInspectionTemplateAction(input: { id: string }): Promise<R> {
  const { organizationId, actor } = await ctx("operations.assign");
  if (!uuid.safeParse(input?.id).success) return { ok: false, error: "Invalid template." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  if (!(await svc.archiveTemplate(db, organizationId, input.id))) return { ok: false, error: "Template not found." };
  await recordAuditEvent({ organizationId, actorUserId: actor, action: "inspection.template.archive", entityType: "inspection_template", entityId: input.id });
  refresh();
  return { ok: true };
}

const startSchema = z.object({
  villaId: uuid.optional().nullable(),
  turnoverId: uuid.optional().nullable(),
  templateId: uuid.optional().nullable(),
  reinspectOf: uuid.optional().nullable(),
});
export async function startInspectionAction(input: z.input<typeof startSchema>): Promise<R<{ id: string; existing: boolean }>> {
  const { organizationId, actor } = await ctx("operations.write");
  const p = startSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid request." };
  const r = await svc.startInspection(organizationId, actor, p.data);
  if (!r.ok) return r;
  if (!r.existing) {
    await recordAuditEvent({ organizationId, actorUserId: actor, action: p.data.reinspectOf ? "inspection.reinspect" : "inspection.start", entityType: "inspection", entityId: r.id, metadata: { villaId: r.villaId, turnoverId: p.data.turnoverId ?? null } });
  }
  refresh();
  return { ok: true, id: r.id, existing: r.existing };
}

const itemSchema = z.object({
  itemId: uuid,
  result: z.enum(["pass", "fail", "na"]),
  note: z.string().trim().max(1000).optional().nullable(),
});
export async function setInspectionItemAction(input: z.input<typeof itemSchema>): Promise<R> {
  const { organizationId } = await ctx("operations.write");
  const p = itemSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid item." };
  return svc.setItemResult(organizationId, p.data.itemId, p.data.result, p.data.note || null);
}

/** Online-only: photo bytes go straight to storage (the offline photo queue is task-bound). */
export async function uploadInspectionItemPhotoAction(formData: FormData): Promise<R<{ dryRun: boolean }>> {
  const { organizationId } = await ctx("operations.write");
  const itemId = String(formData.get("itemId") ?? "");
  const file = formData.get("file");
  if (!uuid.safeParse(itemId).success || !(file instanceof File)) return { ok: false, error: "Invalid upload." };
  if (!MIME.has(file.type)) return { ok: false, error: "Use a JPEG, PNG, WebP or HEIC photo." };
  if (file.size < 1 || file.size > MAX_PHOTO) return { ok: false, error: "Photo must be under 10 MB." };
  const item = await svc.getItemForUpload(organizationId, itemId);
  if (!item) return { ok: false, error: "Item not found or inspection closed." };
  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : file.type === "image/heic" ? "heic" : "jpg";
  const path = `${organizationId}/inspections/${item.inspection_id}/${item.id}-${crypto.randomUUID()}.${ext}`;
  const admin = getSupabaseAdmin();
  let dryRun = false;
  if (admin) {
    const { error } = await admin.storage.from(BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (error) return { ok: false, error: `Photo upload failed: ${error.message}` };
  } else {
    dryRun = true; // storage not configured: metadata only, bytes are NOT saved
  }
  const r = await svc.attachItemPhoto(organizationId, itemId, dryRun ? "dry_run" : BUCKET, path);
  return r.ok ? { ok: true, dryRun } : r;
}

const raiseSchema = z.object({
  itemId: uuid,
  kind: z.enum(["maintenance", "damage"]),
  category: z.enum(["electrical", "plumbing", "ac", "pool", "internet", "furniture", "appliance", "structural", "landscaping", "pest", "other"]).optional(),
  cause: z.enum(["wear", "guest"]).optional(),
  title: z.string().trim().max(200).optional(),
});
export async function raiseTicketFromInspectionItemAction(input: z.input<typeof raiseSchema>): Promise<R<{ kind: "maintenance" | "damage"; id: string; code?: string }>> {
  const { organizationId, actor } = await ctx("operations.write");
  const p = raiseSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid request." };
  const r = await svc.raiseFromItem(organizationId, actor, p.data.itemId, p.data);
  if (!r.ok) return r;
  await recordAuditEvent({ organizationId, actorUserId: actor, action: r.kind === "maintenance" ? "inspection.raise_ticket" : "inspection.raise_damage", entityType: r.kind === "maintenance" ? "maintenance_ticket" : "damage_report", entityId: r.id, metadata: { inspectionItemId: p.data.itemId, cause: p.data.cause ?? null } });
  revalidatePath("/dashboard/operations/maintenance");
  revalidatePath("/dashboard/operations/damage-reports");
  return r;
}

export async function completeInspectionAction(input: { id: string; notes?: string | null }): Promise<R<{ result: "passed" | "failed"; scorePct: number | null; failed: number; turnoverStatus: string | null; already?: boolean }>> {
  const { organizationId, actor } = await ctx("operations.write");
  if (!uuid.safeParse(input?.id).success) return { ok: false, error: "Invalid inspection." };
  const notes = typeof input.notes === "string" ? input.notes.trim().slice(0, 2000) || null : null;
  const r = await svc.completeInspection(organizationId, actor, input.id, notes);
  if (!r.ok || r.already) return r;
  await recordAuditEvent({ organizationId, actorUserId: actor, action: "inspection.complete", entityType: "inspection", entityId: input.id, metadata: { result: r.result, scorePct: r.scorePct, failed: r.failed, turnoverStatus: r.turnoverStatus } });
  refresh(input.id);
  revalidatePath("/dashboard/operations");
  return r;
}

export async function cancelInspectionAction(input: { id: string }): Promise<R> {
  const { organizationId, actor } = await ctx("operations.assign");
  if (!uuid.safeParse(input?.id).success) return { ok: false, error: "Invalid inspection." };
  const r = await svc.cancelInspection(organizationId, input.id);
  if (r.ok) await recordAuditEvent({ organizationId, actorUserId: actor, action: "inspection.cancel", entityType: "inspection", entityId: input.id });
  refresh(input.id);
  return r;
}
