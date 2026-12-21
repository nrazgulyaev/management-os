import "server-only";

import { getSupabaseAdmin } from "@/lib/supabase/admin";

/** Public bucket for org logos (logos are shown on external portals / emails). */
export const ORG_BRANDING_BUCKET = "org-branding";
const ALLOWED = ["image/png", "image/jpeg", "image/webp"];
const SIZE_LIMIT = 2 * 1024 * 1024;
let ensuredAt: number | null = null;

export async function ensureOrgBrandingBucket(): Promise<{ ok: boolean; error?: string }> {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Supabase admin client not configured" };
  if (ensuredAt && Date.now() - ensuredAt < 5 * 60 * 1000) return { ok: true };
  const { data: list, error: listErr } = await admin.storage.listBuckets();
  if (listErr) return { ok: false, error: listErr.message };
  const opts = { public: true, fileSizeLimit: SIZE_LIMIT, allowedMimeTypes: ALLOWED };
  if (!list?.find((b) => b.name === ORG_BRANDING_BUCKET)) {
    const { error } = await admin.storage.createBucket(ORG_BRANDING_BUCKET, opts);
    if (error && !/already exists/i.test(error.message)) return { ok: false, error: error.message };
  } else {
    const { error } = await admin.storage.updateBucket(ORG_BRANDING_BUCKET, opts);
    if (error) return { ok: false, error: error.message };
  }
  ensuredAt = Date.now();
  return { ok: true };
}
