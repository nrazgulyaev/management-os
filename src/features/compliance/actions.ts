"use server";

import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireInternalUser, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { getDb, rowsOf } from "@/lib/db/client";
import { baliToday, CATEGORIES, isIsoDate } from "@/lib/compliance/compliance-pure";

type Result = { ok: true; id: string } | { ok: false; error: string };

const optStr = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));
const optUuid = z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => (v ? v : null));
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || isIsoDate(v), "Invalid date");

const itemSchema = z.object({
  category: z.enum(CATEGORIES),
  title: z.string().trim().min(1, "Title is required").max(200),
  referenceNumber: optStr(120),
  issuer: optStr(160),
  issuedOn: optDate,
  expiresOn: optDate,
  renewalLeadDays: z.coerce.number().int().min(1).max(730).default(60),
  villaId: optUuid,
  staffId: optUuid,
  responsibleUserId: optUuid,
  documentUrl: optStr(500).refine((v) => v === null || /^https?:\/\//i.test(v), "Document link must start with http(s)://"),
  notes: optStr(2000),
});
export type ComplianceItemInput = z.input<typeof itemSchema>;

/** Every client-supplied id must belong to the caller's org. */
async function checkRefs(orgId: string, v: { villaId: string | null; staffId: string | null; responsibleUserId: string | null }): Promise<string | null> {
  const db = getDb();
  if (!db) return "Database not configured";
  if (v.villaId) {
    const r = rowsOf(await db.execute(sql`SELECT 1 FROM villas v JOIN projects p ON p.id = v.project_id WHERE v.id = ${v.villaId} AND p.organization_id = ${orgId}`));
    if (!r[0]) return "Villa not found";
  }
  if (v.staffId) {
    const r = rowsOf(await db.execute(sql`SELECT 1 FROM staff WHERE id = ${v.staffId} AND organization_id = ${orgId}`));
    if (!r[0]) return "Staff member not found";
  }
  if (v.responsibleUserId) {
    const r = rowsOf(await db.execute(sql`SELECT 1 FROM app_users WHERE id = ${v.responsibleUserId} AND organization_id = ${orgId}`));
    if (!r[0]) return "Responsible user not found";
  }
  return null;
}

async function audit(orgId: string, actor: string | null, action: string, id: string, metadata: Record<string, unknown>) {
  await recordAuditEvent({ organizationId: orgId, actorUserId: actor, action, entityType: "compliance_item", entityId: id, metadata });
}

export async function createComplianceItemAction(input: ComplianceItemInput): Promise<Result> {
  await requirePermission("documents.write");
  const orgId = await requireOrgId();
  const user = await requireInternalUser();
  const p = itemSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input" };
  const v = p.data;
  const refErr = await checkRefs(orgId, v);
  if (refErr) return { ok: false, error: refErr };
  const db = getDb();
  if (!db) return { ok: false, error: "Database not configured" };
  const actor = user.appUser?.id ?? null;
  const row = rowsOf<{ id: string }>(
    await db.execute(sql`
      INSERT INTO compliance_items (organization_id, villa_id, staff_id, category, title, reference_number, issuer, issued_on,
        expires_on, renewal_lead_days, responsible_user_id, document_url, notes, created_by)
      VALUES (${orgId}, ${v.villaId}, ${v.staffId}, ${v.category}, ${v.title}, ${v.referenceNumber}, ${v.issuer}, ${v.issuedOn},
        ${v.expiresOn}, ${v.renewalLeadDays}, ${v.responsibleUserId}, ${v.documentUrl}, ${v.notes}, ${actor})
      RETURNING id`),
  )[0];
  await audit(orgId, actor, "compliance.created", row.id, { title: v.title, category: v.category, expiresOn: v.expiresOn });
  revalidatePath("/dashboard/compliance");
  return { ok: true, id: row.id };
}

export async function updateComplianceItemAction(id: string, input: ComplianceItemInput): Promise<Result> {
  await requirePermission("documents.write");
  const orgId = await requireOrgId();
  const user = await requireInternalUser();
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Invalid item" };
  const p = itemSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input" };
  const v = p.data;
  const refErr = await checkRefs(orgId, v);
  if (refErr) return { ok: false, error: refErr };
  const db = getDb();
  if (!db) return { ok: false, error: "Database not configured" };
  const row = rowsOf<{ id: string }>(
    await db.execute(sql`
      UPDATE compliance_items SET villa_id = ${v.villaId}, staff_id = ${v.staffId}, category = ${v.category}, title = ${v.title},
        reference_number = ${v.referenceNumber}, issuer = ${v.issuer}, issued_on = ${v.issuedOn}, expires_on = ${v.expiresOn},
        renewal_lead_days = ${v.renewalLeadDays}, responsible_user_id = ${v.responsibleUserId}, document_url = ${v.documentUrl},
        notes = ${v.notes}, updated_at = now()
       WHERE id = ${id} AND organization_id = ${orgId} RETURNING id`),
  )[0];
  if (!row) return { ok: false, error: "Item not found" };
  await audit(orgId, user.appUser?.id ?? null, "compliance.updated", id, { title: v.title, expiresOn: v.expiresOn });
  revalidatePath("/dashboard/compliance");
  return { ok: true, id };
}

async function setStatus(id: string, status: "renewing" | "archived" | "active", action: string): Promise<Result> {
  await requirePermission("documents.write");
  const orgId = await requireOrgId();
  const user = await requireInternalUser();
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Invalid item" };
  const db = getDb();
  if (!db) return { ok: false, error: "Database not configured" };
  const row = rowsOf<{ id: string }>(
    await db.execute(sql`UPDATE compliance_items SET status = ${status}, updated_at = now() WHERE id = ${id} AND organization_id = ${orgId} RETURNING id`),
  )[0];
  if (!row) return { ok: false, error: "Item not found" };
  await audit(orgId, user.appUser?.id ?? null, action, id, { status });
  revalidatePath("/dashboard/compliance");
  return { ok: true, id };
}

export async function markRenewingAction(id: string): Promise<Result> {
  return setStatus(id, "renewing", "compliance.renewing");
}
export async function archiveComplianceItemAction(id: string): Promise<Result> {
  return setStatus(id, "archived", "compliance.archived");
}

/** Renewed → record the new expiry (and optional new reference); the item goes back to `active`
 *  with the new date, so the radar and alerts start a fresh cycle. */
export async function markRenewedAction(id: string, newExpiry: string, newReference?: string | null): Promise<Result> {
  await requirePermission("documents.write");
  const orgId = await requireOrgId();
  const user = await requireInternalUser();
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Invalid item" };
  if (!isIsoDate(newExpiry)) return { ok: false, error: "Enter the new expiry date" };
  const ref = newReference?.trim() ? newReference.trim().slice(0, 120) : null;
  const db = getDb();
  if (!db) return { ok: false, error: "Database not configured" };
  const prev = rowsOf<{ expires_on: string | null }>(
    await db.execute(sql`SELECT expires_on::text AS expires_on FROM compliance_items WHERE id = ${id} AND organization_id = ${orgId}`),
  )[0];
  if (!prev) return { ok: false, error: "Item not found" };
  if (prev.expires_on && newExpiry <= prev.expires_on) return { ok: false, error: "New expiry must be after the current expiry" };
  await db.execute(sql`
    UPDATE compliance_items SET expires_on = ${newExpiry}, issued_on = ${baliToday()}::date, status = 'active',
      reference_number = COALESCE(${ref}, reference_number), updated_at = now()
     WHERE id = ${id} AND organization_id = ${orgId}`);
  await audit(orgId, user.appUser?.id ?? null, "compliance.renewed", id, { previousExpiry: prev.expires_on, newExpiry });
  revalidatePath("/dashboard/compliance");
  return { ok: true, id };
}
