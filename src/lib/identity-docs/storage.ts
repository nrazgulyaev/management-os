import "server-only";

import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { IDENTITY_BUCKET } from "./rules";

/**
 * Storage seam for identity documents. The default implementation talks to the
 * PRIVATE Supabase bucket via the service-role client; when storage is not
 * configured (`configured === false`) uploads are refused with an honest
 * message and the purge job runs in dry-run (rows are NOT marked purged, so a
 * later run with storage configured still deletes the objects).
 *
 * Nothing here ever returns a public URL: staff view URLs are short-lived
 * signed URLs (default 60 s).
 */
export interface IdentityStorage {
  readonly configured: boolean;
  createSignedUpload(path: string): Promise<{ signedUrl: string } | null>;
  exists(path: string): Promise<boolean>;
  createSignedView(path: string, expirySeconds: number): Promise<string | null>;
  /** Deletes objects; ok when they are removed or already absent. Desk scans live in another bucket. */
  remove(paths: string[], bucket?: string): Promise<{ ok: boolean; error?: string }>;
}

export const VIEW_URL_TTL_SECONDS = 60;

class SupabaseIdentityStorage implements IdentityStorage {
  get configured(): boolean {
    return getSupabaseAdmin() !== null;
  }
  async createSignedUpload(path: string) {
    const admin = getSupabaseAdmin();
    if (!admin) return null;
    const { data, error } = await admin.storage.from(IDENTITY_BUCKET).createSignedUploadUrl(path);
    if (error || !data) return null;
    return { signedUrl: data.signedUrl };
  }
  async exists(path: string) {
    const admin = getSupabaseAdmin();
    if (!admin) return false;
    const { data } = await admin.storage.from(IDENTITY_BUCKET).exists(path);
    return Boolean(data);
  }
  async createSignedView(path: string, expirySeconds: number) {
    const admin = getSupabaseAdmin();
    if (!admin) return null;
    const { data, error } = await admin.storage.from(IDENTITY_BUCKET).createSignedUrl(path, expirySeconds);
    if (error || !data) return null;
    return data.signedUrl;
  }
  async remove(paths: string[], bucket: string = IDENTITY_BUCKET) {
    const admin = getSupabaseAdmin();
    if (!admin) return { ok: false, error: "Storage is not configured." };
    if (paths.length === 0) return { ok: true };
    const { error } = await admin.storage.from(bucket).remove(paths);
    return error ? { ok: false, error: error.message } : { ok: true };
  }
}

let override: IdentityStorage | null = null;
const real = new SupabaseIdentityStorage();

export function getIdentityStorage(): IdentityStorage {
  return override ?? real;
}

/** Test seam. */
export function _setIdentityStorageForTest(s: IdentityStorage | null): void {
  override = s;
}
