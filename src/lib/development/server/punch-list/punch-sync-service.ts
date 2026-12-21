import "server-only";

import { sql } from "drizzle-orm";
import { rowsOf } from "@/lib/db/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { DEV_PHOTO_BUCKET, DEV_PHOTO_MAX_BYTES, extForMime, isAllowedPhotoMime } from "@/lib/development/photos/photo-pure";
import { resolveItemRef, type PunchCtx } from "./punch-service";

/**
 * Queued punch photos: request signed URL (deterministic path from the client upload
 * id) -> device PUT -> register (documents + punch_item_photos, unique per client
 * upload id). The snag is addressed by server id or by the client op id of its
 * offline create; an unsynced create is a retryable "not synced yet", never an error.
 */
type Fail = { ok: false; error: string; retry?: boolean };
export interface PhotoArgs {
  clientUploadId: string;
  itemId?: string | null;
  itemClientId?: string | null;
  kind: "before" | "after";
  caption?: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

async function resolve(c: PunchCtx, a: PhotoArgs) {
  if (!isAllowedPhotoMime(a.mimeType)) return { ok: false, error: `Unsupported file type ${a.mimeType}` } as Fail;
  if (a.sizeBytes > DEV_PHOTO_MAX_BYTES) return { ok: false, error: "File too large (max 10 MB)" } as Fail;
  const item = await resolveItemRef(c, { id: a.itemId, clientId: a.itemClientId });
  if (!item) {
    return a.itemClientId && !a.itemId
      ? ({ ok: false, error: "Snag is not synced yet, retrying.", retry: true } as Fail)
      : ({ ok: false, error: "Snag not found." } as Fail);
  }
  const [pr] = rowsOf<{ slug: string }>(
    await c.db.execute(sql`SELECT slug FROM projects WHERE id = ${item.project_id} AND organization_id = ${c.organizationId}`),
  );
  if (!pr) return { ok: false, error: "Snag not found." } as Fail;
  const path = `${pr.slug}/punch/${item.code}/${a.clientUploadId}.${extForMime(a.mimeType, a.fileName)}`;
  return { ok: true as const, item, path };
}

async function existingPhoto(c: PunchCtx, clientUploadId: string) {
  const [r] = rowsOf<{ id: string; punch_item_id: string }>(
    await c.db.execute(sql`SELECT id, punch_item_id FROM punch_item_photos WHERE client_upload_id = ${clientUploadId}::uuid AND organization_id = ${c.organizationId}`),
  );
  return r ?? null;
}

export async function requestPunchPhotoUpload(
  c: PunchCtx,
  a: PhotoArgs,
): Promise<Fail | { ok: true; alreadyUploaded?: boolean; dryRun?: boolean; signedUrl?: string; path?: string }> {
  const r = await resolve(c, a);
  if (!r.ok) return r;
  if (await existingPhoto(c, a.clientUploadId)) return { ok: true, alreadyUploaded: true };
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: true, dryRun: true };
  const { data, error } = await admin.storage.from(DEV_PHOTO_BUCKET).createSignedUploadUrl(r.path);
  if (error || !data) {
    if (error && /exist|duplicate/i.test(error.message)) return { ok: true, path: r.path };
    return { ok: false, error: `Photo storage unavailable: ${error?.message ?? "no URL"}`, retry: true };
  }
  return { ok: true, signedUrl: data.signedUrl, path: r.path };
}

export async function registerPunchPhoto(
  c: PunchCtx,
  a: PhotoArgs & { dryRun?: boolean },
): Promise<Fail | { ok: true; replayed?: boolean; photoId: string; itemId: string }> {
  const r = await resolve(c, a);
  if (!r.ok) return r;
  const prior = await existingPhoto(c, a.clientUploadId);
  if (prior) return { ok: true, replayed: true, photoId: prior.id, itemId: prior.punch_item_id };
  const dry = !getSupabaseAdmin() || a.dryRun === true;
  const bucket = dry ? "dry_run" : DEV_PHOTO_BUCKET;
  const out = await c.db.transaction(async (tx) => {
    const [doc] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO documents (organization_id, title, document_type, entity_type, entity_id, storage_bucket, storage_path,
                               file_name, mime_type, size_bytes, visibility, uploaded_by)
        VALUES (${c.organizationId}, ${a.caption || a.fileName}, 'photo', 'punch_item', ${r.item.id}, ${bucket}, ${r.path},
                ${a.fileName}, ${a.mimeType}, ${a.sizeBytes}, 'internal', ${c.userId})
        RETURNING id`),
    );
    const ph = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO punch_item_photos (organization_id, punch_item_id, document_id, kind, caption, uploaded_by, client_upload_id)
        VALUES (${c.organizationId}, ${r.item.id}, ${doc.id}, ${a.kind}, ${a.caption ?? null}, ${c.userId}, ${a.clientUploadId}::uuid)
        ON CONFLICT (organization_id, client_upload_id) WHERE client_upload_id IS NOT NULL DO NOTHING
        RETURNING id`),
    );
    if (!ph[0]) {
      // Concurrent replay won: drop our document row so nothing is orphaned.
      await tx.execute(sql`DELETE FROM documents WHERE id = ${doc.id} AND organization_id = ${c.organizationId}`);
      return null;
    }
    return ph[0].id;
  });
  if (!out) {
    const again = await existingPhoto(c, a.clientUploadId);
    return { ok: true, replayed: true, photoId: again?.id ?? "", itemId: r.item.id };
  }
  return { ok: true, photoId: out, itemId: r.item.id };
}
