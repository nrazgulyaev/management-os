import "server-only";

import { sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb, rowsOf } from "@/lib/db/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";

/**
 * Punch photo upload/delete. Same pipeline + bucket as QA/QC issue photos
 * (`dev-os-site-photos`, documents row, dry-run when storage is not configured).
 */
const BUCKET = "dev-os-site-photos";
const MAX_BYTES = 10 * 1024 * 1024;
const MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/heic"]);

const uploadSchema = z.object({
  punchItemId: z.string().uuid(),
  kind: z.enum(["before", "after"]),
  caption: z.string().max(500).nullish(),
  fileName: z.string().min(1).max(256),
  mimeType: z.string().min(1).max(64),
  sizeBytes: z.number().int().min(1),
  fileBase64: z.string().min(1),
});

export async function uploadPunchPhoto(input: z.input<typeof uploadSchema>) {
  const p = uploadSchema.parse(input);
  const user = await requireInternalUser();
  const orgId = await requireOrgId();
  if (!user.appUser?.id) throw new Error("Authenticated app user required");
  if (!MIME.has(p.mimeType)) throw new Error(`Unsupported MIME type ${p.mimeType}`);
  if (p.sizeBytes > MAX_BYTES) throw new Error("File too large (max 10 MB)");
  const db = requireDb();
  const [item] = rowsOf<{ id: string; code: string; slug: string }>(
    await db.execute(sql`
      SELECT pi.id, pi.code, pr.slug FROM punch_items pi
        JOIN projects pr ON pr.id = pi.project_id AND pr.organization_id = ${orgId}
       WHERE pi.id = ${p.punchItemId} AND pi.organization_id = ${orgId}`),
  );
  if (!item) throw new Error("Snag not found");

  const ext = (p.fileName.split(".").pop() ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${item.slug}/punch/${item.code}/${crypto.randomUUID()}.${ext}`;
  const admin = getSupabaseAdmin();
  const dryRun = !admin;
  if (admin) {
    const { error } = await admin.storage.from(BUCKET).upload(path, Buffer.from(p.fileBase64, "base64"), { contentType: p.mimeType, upsert: false });
    if (error) throw new Error(`Storage upload failed: ${error.message}`);
  }
  const bucket = dryRun ? "dry_run" : BUCKET;
  const out = await db.transaction(async (tx) => {
    const [doc] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO documents (organization_id, title, document_type, entity_type, entity_id, storage_bucket, storage_path,
                               file_name, mime_type, size_bytes, visibility, uploaded_by)
        VALUES (${orgId}, ${p.caption ?? p.fileName}, 'photo', 'punch_item', ${item.id}, ${bucket}, ${path},
                ${p.fileName}, ${p.mimeType}, ${p.sizeBytes}, 'internal', ${user.appUser!.id})
        RETURNING id`),
    );
    const [ph] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO punch_item_photos (organization_id, punch_item_id, document_id, kind, caption, uploaded_by)
        VALUES (${orgId}, ${item.id}, ${doc.id}, ${p.kind}, ${p.caption ?? null}, ${user.appUser!.id})
        RETURNING id`),
    );
    return { photoId: ph.id, documentId: doc.id };
  });
  await recordAuditEvent({
    organizationId: orgId, actorUserId: user.appUser.id, action: "punch_item.photo_add",
    entityType: "punch_item", entityId: item.id, metadata: { kind: p.kind, code: item.code, dryRun },
  });
  return { ...out, dryRun };
}

export async function deletePunchPhoto(photoId: string) {
  z.string().uuid().parse(photoId);
  const user = await requireInternalUser();
  const orgId = await requireOrgId();
  const db = requireDb();
  const res = await db.transaction(async (tx) => {
    const [ph] = rowsOf<{ id: string; document_id: string; punch_item_id: string; bucket: string | null; path: string | null }>(
      await tx.execute(sql`
        SELECT f.id, f.document_id, f.punch_item_id, d.storage_bucket AS bucket, d.storage_path AS path
          FROM punch_item_photos f JOIN documents d ON d.id = f.document_id AND d.organization_id = ${orgId}
         WHERE f.id = ${photoId} AND f.organization_id = ${orgId}`),
    );
    if (!ph) throw new Error("Photo not found");
    await tx.execute(sql`DELETE FROM punch_item_photos WHERE id = ${ph.id} AND organization_id = ${orgId}`);
    await tx.execute(sql`DELETE FROM documents WHERE id = ${ph.document_id} AND organization_id = ${orgId}`);
    return ph;
  });
  const admin = getSupabaseAdmin();
  if (admin && res.bucket === BUCKET && res.path) await admin.storage.from(BUCKET).remove([res.path]).catch(() => undefined);
  await recordAuditEvent({
    organizationId: orgId, actorUserId: user.appUser?.id ?? null, action: "punch_item.photo_delete",
    entityType: "punch_item", entityId: res.punch_item_id, metadata: { photoId },
  });
  return { deleted: true };
}
