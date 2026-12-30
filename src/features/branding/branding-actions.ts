"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb } from "@/lib/db/client";
import { orgBranding } from "@/lib/db/schema/org-branding";
import { recordAuditEvent } from "@/features/audit/services";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { validateBranding, validateLogoFile } from "@/lib/branding/branding-pure";
import { ensureOrgBrandingBucket, ORG_BRANDING_BUCKET } from "./ensure-bucket";

export type BrandingResult =
  | { ok: true; message?: string; accentAdjustedFrom?: string | null }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

const extFor: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function bust() {
  // External surfaces read branding per request; revalidate the settings pages.
  revalidatePath("/dashboard/settings/branding");
  revalidatePath("/development-os/settings/branding");
}

/**
 * Save the calling org's branding. Org comes ONLY from the session; the
 * `branding.manage` permission (super_admin / director) is enforced here.
 */
export async function saveBrandingAction(input: {
  displayName?: string | null;
  accentHex?: string | null;
  supportEmail?: string | null;
  supportPhone?: string | null;
  legalName?: string | null;
  showPoweredBy?: boolean;
}): Promise<BrandingResult> {
  const ctx = await requirePermission("branding.manage");
  const organizationId = await requireOrgId();
  const v = validateBranding(input ?? {});
  if (!v.ok) return { ok: false, error: "Fix the highlighted fields.", fieldErrors: v.errors };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const actor = ctx.appUser?.id ?? null;
  const values = {
    displayName: v.value.displayName,
    accentHex: v.value.accentHex,
    supportEmail: v.value.supportEmail,
    supportPhone: v.value.supportPhone,
    legalName: v.value.legalName,
    showPoweredBy: v.value.showPoweredBy,
    updatedByUserId: actor,
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(orgBranding)
    .values({ organizationId, ...values })
    .onConflictDoUpdate({ target: orgBranding.organizationId, set: values })
    .returning({ id: orgBranding.id });
  await recordAuditEvent({
    organizationId,
    actorUserId: actor,
    action: "branding.updated",
    entityType: "org_branding",
    entityId: row?.id,
    metadata: { accentHex: v.value.accentHex, showPoweredBy: v.value.showPoweredBy },
  });
  bust();
  return {
    ok: true,
    accentAdjustedFrom: v.value.accentAdjustedFrom,
    message: v.value.accentAdjustedFrom
      ? `Saved. The colour is a little darker now, ${v.value.accentHex}, so white text can be read on it.`
      : "Branding saved.",
  };
}

/** Upload / replace the logo (PNG/JPEG/WebP, ≤2 MB) into the public org-branding bucket. */
export async function uploadBrandingLogoAction(formData: FormData): Promise<BrandingResult> {
  const ctx = await requirePermission("branding.manage");
  const organizationId = await requireOrgId();
  const file = formData.get("logo");
  if (!(file instanceof File)) return { ok: false, error: "Choose a logo file." };
  const bad = validateLogoFile(file);
  if (bad) return { ok: false, error: bad };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Storage is not configured." };
  const bucket = await ensureOrgBrandingBucket();
  if (!bucket.ok) return { ok: false, error: bucket.error ?? "Storage bucket error." };

  const [prev] = await db
    .select({ path: orgBranding.logoStoragePath })
    .from(orgBranding)
    .where(eq(orgBranding.organizationId, organizationId))
    .limit(1);
  // Path is derived from the SESSION org only; unique per upload to defeat CDN caching.
  const path = `org/${organizationId}/logo-${Date.now()}.${extFor[file.type]}`;
  const { error: upErr } = await admin.storage
    .from(ORG_BRANDING_BUCKET)
    .upload(path, new Uint8Array(await file.arrayBuffer()), { contentType: file.type, upsert: false });
  if (upErr) return { ok: false, error: upErr.message };
  const url = admin.storage.from(ORG_BRANDING_BUCKET).getPublicUrl(path).data.publicUrl;
  const actor = ctx.appUser?.id ?? null;
  const values = { logoUrl: url, logoStoragePath: path, logoMime: file.type, updatedByUserId: actor, updatedAt: new Date() };
  const [row] = await db
    .insert(orgBranding)
    .values({ organizationId, ...values })
    .onConflictDoUpdate({ target: orgBranding.organizationId, set: values })
    .returning({ id: orgBranding.id });
  if (prev?.path) await admin.storage.from(ORG_BRANDING_BUCKET).remove([prev.path]).catch(() => null);
  await recordAuditEvent({
    organizationId,
    actorUserId: actor,
    action: "branding.logo_uploaded",
    entityType: "org_branding",
    entityId: row?.id,
    metadata: { mime: file.type, bytes: file.size },
  });
  bust();
  return { ok: true, message: "Logo uploaded." };
}

export async function removeBrandingLogoAction(): Promise<BrandingResult> {
  const ctx = await requirePermission("branding.manage");
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const [prev] = await db
    .select({ id: orgBranding.id, path: orgBranding.logoStoragePath })
    .from(orgBranding)
    .where(eq(orgBranding.organizationId, organizationId))
    .limit(1);
  if (!prev) return { ok: true, message: "No logo to remove." };
  await db
    .update(orgBranding)
    .set({ logoUrl: null, logoStoragePath: null, logoMime: null, updatedByUserId: ctx.appUser?.id ?? null, updatedAt: new Date() })
    .where(eq(orgBranding.organizationId, organizationId));
  const admin = getSupabaseAdmin();
  if (admin && prev.path) await admin.storage.from(ORG_BRANDING_BUCKET).remove([prev.path]).catch(() => null);
  await recordAuditEvent({
    organizationId,
    actorUserId: ctx.appUser?.id ?? null,
    action: "branding.logo_removed",
    entityType: "org_branding",
    entityId: prev.id,
    metadata: {},
  });
  bust();
  return { ok: true, message: "Logo removed." };
}
