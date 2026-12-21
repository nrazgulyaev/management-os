import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import * as svc from "./inspection-service";

/**
 * Queued inspection photos: request a signed upload URL (deterministic path keyed
 * by the client upload id, so a retry targets the same object) -> device PUTs the
 * bytes -> register stamps the item. Every id is re-checked against the org; the
 * path is recomputed server-side, never taken from the client.
 */
const BUCKET = "task-attachments";
const MAX_PHOTO = 10 * 1024 * 1024;
const MIME_EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" };

type Fail = { ok: false; error: string };

/** Already-confirmed upload (this client id is the item's photo): a replay is a no-op even after the inspection closed. */
async function alreadyStamped(org: string, itemId: string, clientUploadId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const [cur] = rowsOf<{ photo_client_upload_id: string | null }>(
    await db.execute(sql`SELECT photo_client_upload_id::text FROM inspection_items WHERE id = ${itemId}::uuid AND organization_id = ${org}::uuid`),
  );
  return cur?.photo_client_upload_id === clientUploadId;
}

async function target(org: string, itemId: string, mime: string, size: number) {
  const ext = MIME_EXT[mime];
  if (!ext) return { ok: false, error: "Use a JPEG, PNG, WebP or HEIC photo (unsupported type)." } as Fail;
  if (!(size >= 1 && size <= MAX_PHOTO)) return { ok: false, error: "Photo must be under 10 MB (too large)." } as Fail;
  const item = await svc.getItemForUpload(org, itemId);
  if (!item) return { ok: false, error: "Item not found or inspection already closed." } as Fail;
  return { ok: true as const, item, ext };
}

export async function requestInspectionPhotoUpload(
  org: string,
  a: { clientUploadId: string; itemId: string; mimeType: string; sizeBytes: number },
): Promise<Fail | { ok: true; alreadyUploaded?: boolean; dryRun?: boolean; signedUrl?: string; path?: string }> {
  if (await alreadyStamped(org, a.itemId, a.clientUploadId)) return { ok: true, alreadyUploaded: true };
  const t = await target(org, a.itemId, a.mimeType, a.sizeBytes);
  if (!t.ok) return t;
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: true, dryRun: true };
  const path = `${org}/inspections/${t.item.inspection_id}/${a.itemId}-${a.clientUploadId}.${t.ext}`;
  const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) {
    // The bytes of an earlier attempt are already there: go straight to register.
    if (error && /exist|duplicate/i.test(error.message)) return { ok: true, path, alreadyUploaded: false, signedUrl: undefined };
    return { ok: false, error: `Photo storage unavailable: ${error?.message ?? "no URL"}` };
  }
  return { ok: true, signedUrl: data.signedUrl, path };
}

export async function registerInspectionPhoto(
  org: string,
  a: { clientUploadId: string; itemId: string; mimeType: string; sizeBytes: number; dryRun?: boolean },
): Promise<Fail | { ok: true; replayed?: boolean }> {
  if (await alreadyStamped(org, a.itemId, a.clientUploadId)) return { ok: true, replayed: true };
  const t = await target(org, a.itemId, a.mimeType, a.sizeBytes);
  if (!t.ok) return t;
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const admin = getSupabaseAdmin();
  const dry = !admin || a.dryRun === true;
  const path = dry ? `dry_run/${a.clientUploadId}.${t.ext}` : `${org}/inspections/${t.item.inspection_id}/${a.itemId}-${a.clientUploadId}.${t.ext}`;
  await db.execute(sql`
    UPDATE inspection_items SET photo_bucket = ${dry ? "dry_run" : BUCKET}, photo_path = ${path}, photo_client_upload_id = ${a.clientUploadId}::uuid
     WHERE id = ${a.itemId}::uuid AND organization_id = ${org}::uuid`);
  return { ok: true };
}
