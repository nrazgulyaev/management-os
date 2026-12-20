import "server-only";

import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb, rowsOf } from "@/lib/db/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { recordAuditEvent } from "@/features/audit/services";
import {
  DEV_PHOTO_BUCKET,
  DEV_PHOTO_MAX_BYTES,
  buildDevPhotoPath,
  canAddToReport,
  isAllowedPhotoMime,
  photoTitle,
} from "@/lib/development/photos/photo-pure";

/**
 * Dev OS photo destinations (migration 0222). Core logic takes `orgId` and
 * `userId` explicitly; the "use server" wrappers in photo-actions.ts derive
 * them from the session (never from the client). Every client-supplied id is
 * re-checked against the org before it is read or written.
 */

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const uuid = z.string().uuid();
export const requestUploadSchema = z.object({
  clientUploadId: uuid,
  target: z.enum(["site_report", "inbox"]),
  siteReportId: uuid.nullish(),
  projectId: uuid.nullish(),
  villaId: uuid.nullish(),
  location: z.string().trim().max(200).nullish(),
  caption: z.string().trim().max(500).nullish(),
  fileName: z.string().min(1).max(256),
  mimeType: z.string().min(1).max(64),
  sizeBytes: z.number().int().min(1),
  takenAt: z.string().datetime().nullish(),
  gpsLat: z.number().min(-90).max(90).nullish(),
  gpsLng: z.number().min(-180).max(180).nullish(),
});
export type RequestUploadInput = z.input<typeof requestUploadSchema>;

type UploadRow = {
  id: string;
  organization_id: string;
  upload_status: string;
  storage_path: string;
  storage_bucket: string;
  target_kind: string;
};

async function signedUploadFor(path: string): Promise<{ signedUrl: string; token: string } | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data, error } = await admin.storage.from(DEV_PHOTO_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return null;
  return { signedUrl: data.signedUrl, token: data.token };
}

const STORAGE_OFF =
  "Storage is not configured (needs SUPABASE_SERVICE_ROLE_KEY and the dev-os-site-photos bucket). The photo stays queued on this device.";

export async function requestDevPhotoUpload(
  orgId: string,
  userId: string | null,
  raw: RequestUploadInput,
): Promise<Result<{ uploadId: string; alreadyUploaded?: boolean; signedUrl?: string; token?: string; path?: string }>> {
  const parsed = requestUploadSchema.safeParse(raw);
  if (!parsed.success) return fail("Review the upload request: " + parsed.error.issues[0]?.message);
  const p = parsed.data;
  if (!isAllowedPhotoMime(p.mimeType)) return fail(`Unsupported file type ${p.mimeType}`);
  if (p.sizeBytes > DEV_PHOTO_MAX_BYTES) return fail("File too large (max 10 MB)");
  const db = requireDb();

  // Idempotent retry: same client id -> same row, but only inside the caller's org.
  const [existing] = rowsOf<UploadRow>(
    await db.execute(sql`SELECT id, organization_id, upload_status, storage_path, storage_bucket, target_kind
                           FROM dev_photo_uploads WHERE client_upload_id = ${p.clientUploadId}`),
  );
  if (existing) {
    if (existing.organization_id !== orgId) return fail("Upload target not found");
    if (existing.upload_status === "uploaded") return { ok: true, uploadId: existing.id, alreadyUploaded: true };
    const signed = await signedUploadFor(existing.storage_path);
    if (!signed) return fail(STORAGE_OFF);
    return { ok: true, uploadId: existing.id, ...signed, path: existing.storage_path };
  }

  // Resolve + org-check the destination.
  let projectId: string;
  let projectSlug: string;
  let reportDate: string | null = null;
  let siteReportId: string | null = null;
  let villaId: string | null = null;
  if (p.target === "site_report") {
    if (!p.siteReportId) return fail("Choose a site report");
    const [rep] = rowsOf<{ id: string; status: string; report_date: string; project_id: string; slug: string }>(
      await db.execute(sql`
        SELECT sr.id, sr.status, sr.report_date::text AS report_date, sr.project_id, pr.slug
          FROM site_reports sr JOIN projects pr ON pr.id = sr.project_id AND pr.organization_id = ${orgId}
         WHERE sr.id = ${p.siteReportId} AND sr.organization_id = ${orgId}`),
    );
    if (!rep) return fail("Site report not found");
    if (!canAddToReport(rep.status)) return fail(`Cannot add photos to a ${rep.status} report`);
    projectId = rep.project_id;
    projectSlug = rep.slug;
    reportDate = rep.report_date;
    siteReportId = rep.id;
  } else {
    if (!p.projectId) return fail("Choose a project");
    const [pr] = rowsOf<{ id: string; slug: string }>(
      await db.execute(sql`SELECT id, slug FROM projects WHERE id = ${p.projectId} AND organization_id = ${orgId}`),
    );
    if (!pr) return fail("Project not found");
    projectId = pr.id;
    projectSlug = pr.slug;
  }
  if (p.villaId) {
    const [v] = rowsOf<{ id: string }>(
      await db.execute(sql`SELECT v.id FROM villas v JOIN projects pr ON pr.id = v.project_id
                            WHERE v.id = ${p.villaId} AND v.project_id = ${projectId} AND pr.organization_id = ${orgId}`),
    );
    if (!v) return fail("Unit not found in this project");
    villaId = v.id;
  }

  const path = buildDevPhotoPath({
    projectSlug, target: p.target, uniqueId: randomUUID(), mime: p.mimeType, fileName: p.fileName, reportDate,
  });
  const signed = await signedUploadFor(path);
  if (!signed) return fail(STORAGE_OFF);

  const [row] = rowsOf<{ id: string }>(
    await db.execute(sql`
      INSERT INTO dev_photo_uploads (organization_id, client_upload_id, target_kind, project_id, site_report_id, villa_id, location, caption,
                                     file_name, mime_type, size_bytes, storage_bucket, storage_path, taken_at, gps_lat, gps_lng,
                                     inbox_status, uploaded_by)
      VALUES (${orgId}, ${p.clientUploadId}, ${p.target}, ${projectId}, ${siteReportId}, ${villaId}, ${p.location || null}, ${p.caption || null},
              ${p.fileName}, ${p.mimeType}, ${p.sizeBytes}, ${DEV_PHOTO_BUCKET}, ${path}, ${p.takenAt ?? null},
              ${p.gpsLat != null ? p.gpsLat.toFixed(7) : null}, ${p.gpsLng != null ? p.gpsLng.toFixed(7) : null},
              ${p.target === "inbox" ? "open" : null}, ${userId})
      ON CONFLICT (client_upload_id) DO NOTHING
      RETURNING id`),
  );
  if (!row) return fail("Upload already in progress, retry");
  return { ok: true, uploadId: row.id, ...signed, path };
}

async function objectExists(path: string): Promise<boolean> {
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  const i = path.lastIndexOf("/");
  const dir = path.slice(0, i);
  const name = path.slice(i + 1);
  const { data, error } = await admin.storage.from(DEV_PHOTO_BUCKET).list(dir, { search: name, limit: 5 });
  if (error) return false;
  return (data ?? []).some((o) => o.name === name);
}

export async function registerDevPhotoUpload(
  orgId: string,
  userId: string | null,
  uploadId: string,
): Promise<Result<{ photoId: string | null; documentId: string | null }>> {
  if (!uuid.safeParse(uploadId).success) return fail("Upload not found");
  const db = requireDb();
  const [row] = rowsOf<{
    id: string; upload_status: string; target_kind: string; storage_path: string; project_id: string; site_report_id: string | null;
    caption: string | null; file_name: string; mime_type: string; size_bytes: string; taken_at: string | null;
    gps_lat: string | null; gps_lng: string | null; document_id: string | null; site_report_photo_id: string | null;
  }>(await db.execute(sql`SELECT * FROM dev_photo_uploads WHERE id = ${uploadId} AND organization_id = ${orgId}`));
  if (!row) return fail("Upload not found");
  if (row.upload_status === "uploaded") return { ok: true, photoId: row.site_report_photo_id, documentId: row.document_id };

  if (!(await objectExists(row.storage_path))) return fail("The file has not reached storage yet, retry");

  const out = await db.transaction(async (tx) => {
    // Claim: only one concurrent register finalises the row.
    const [claimed] = rowsOf<{ id: string }>(
      await tx.execute(sql`UPDATE dev_photo_uploads SET upload_status = 'uploaded', uploaded_at = now()
                            WHERE id = ${row.id} AND organization_id = ${orgId} AND upload_status = 'pending' RETURNING id`),
    );
    if (!claimed) return { claimed: false as const };

    let reportOk = true;
    if (row.target_kind === "site_report") {
      const [rep] = rowsOf<{ status: string }>(
        await tx.execute(sql`SELECT status FROM site_reports WHERE id = ${row.site_report_id} AND organization_id = ${orgId}`),
      );
      reportOk = !!rep && canAddToReport(rep.status);
    }
    const entityType = row.target_kind === "site_report" ? "site_report" : "dev_photo_inbox";
    const entityId = row.target_kind === "site_report" ? row.site_report_id : row.id;
    const [doc] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO documents (organization_id, title, document_type, entity_type, entity_id, storage_bucket, storage_path,
                               file_name, mime_type, size_bytes, visibility, uploaded_by)
        VALUES (${orgId}, ${photoTitle(row.caption, row.file_name)}, 'photo', ${entityType}, ${entityId}, ${DEV_PHOTO_BUCKET},
                ${row.storage_path}, ${row.file_name}, ${row.mime_type}, ${Number(row.size_bytes)}, 'internal', ${userId})
        RETURNING id`),
    );
    let photoId: string | null = null;
    if (row.target_kind === "site_report") {
      if (!reportOk) {
        // Report was reviewed/flagged while the photo was queued: park it in the inbox instead of losing it.
        await tx.execute(sql`UPDATE dev_photo_uploads SET target_kind = 'inbox', inbox_status = 'open', site_report_id = NULL, document_id = ${doc.id}
                              WHERE id = ${row.id} AND organization_id = ${orgId}`);
        await tx.execute(sql`UPDATE documents SET entity_type = 'dev_photo_inbox', entity_id = ${row.id} WHERE id = ${doc.id} AND organization_id = ${orgId}`);
        return { claimed: true as const, photoId: null, documentId: doc.id, parked: true };
      }
      const [ph] = rowsOf<{ id: string }>(
        await tx.execute(sql`
          INSERT INTO site_report_photos (organization_id, site_report_id, document_id, caption, photo_taken_at, gps_lat, gps_lng, uploaded_by)
          VALUES (${orgId}, ${row.site_report_id}, ${doc.id}, ${row.caption}, ${row.taken_at ?? new Date().toISOString()}, ${row.gps_lat}, ${row.gps_lng}, ${userId})
          RETURNING id`),
      );
      photoId = ph.id;
    }
    await tx.execute(sql`UPDATE dev_photo_uploads SET document_id = ${doc.id}, site_report_photo_id = ${photoId}
                          WHERE id = ${row.id} AND organization_id = ${orgId}`);
    return { claimed: true as const, photoId, documentId: doc.id, parked: false };
  });
  if (!out.claimed) return { ok: true, photoId: row.site_report_photo_id, documentId: row.document_id };
  await recordAuditEvent({
    organizationId: orgId, actorUserId: userId, action: "dev_photo.uploaded", entityType: "dev_photo_upload", entityId: row.id,
    metadata: { target: out.parked ? "inbox" : row.target_kind, parkedFromClosedReport: out.parked },
  });
  return { ok: true, photoId: out.photoId, documentId: out.documentId };
}

type InboxRow = {
  id: string; project_id: string; document_id: string | null; caption: string | null; taken_at: string | null;
  gps_lat: string | null; gps_lng: string | null; inbox_status: string | null; upload_status: string; target_kind: string;
};

async function loadInbox(orgId: string, id: string): Promise<InboxRow | null> {
  const db = requireDb();
  const [r] = rowsOf<InboxRow>(
    await db.execute(sql`SELECT id, project_id, document_id, caption, taken_at, gps_lat, gps_lng, inbox_status, upload_status, target_kind
                           FROM dev_photo_uploads WHERE id = ${id} AND organization_id = ${orgId}`),
  );
  return r ?? null;
}

export async function attachInboxPhotoToSiteReport(orgId: string, userId: string | null, id: string, siteReportId: string): Promise<Result<{ photoId: string }>> {
  if (!uuid.safeParse(id).success || !uuid.safeParse(siteReportId).success) return fail("Not found");
  const photo = await loadInbox(orgId, id);
  if (!photo || photo.target_kind !== "inbox" || photo.upload_status !== "uploaded" || !photo.document_id) return fail("Photo not found");
  if (photo.inbox_status !== "open") return fail("Photo is already filed");
  const db = requireDb();
  const [rep] = rowsOf<{ status: string; project_id: string }>(
    await db.execute(sql`SELECT status, project_id FROM site_reports WHERE id = ${siteReportId} AND organization_id = ${orgId}`),
  );
  if (!rep) return fail("Site report not found");
  if (rep.project_id !== photo.project_id) return fail("That report belongs to a different project");
  if (!canAddToReport(rep.status)) return fail(`Cannot add photos to a ${rep.status} report`);
  const res = await db.transaction(async (tx) => {
    const [c] = rowsOf<{ id: string }>(
      await tx.execute(sql`UPDATE dev_photo_uploads SET inbox_status = 'attached', attached_site_report_id = ${siteReportId}, attached_by = ${userId}, attached_at = now()
                            WHERE id = ${id} AND organization_id = ${orgId} AND inbox_status = 'open' RETURNING id`),
    );
    if (!c) return null;
    const [ph] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO site_report_photos (organization_id, site_report_id, document_id, caption, photo_taken_at, gps_lat, gps_lng, uploaded_by)
        VALUES (${orgId}, ${siteReportId}, ${photo.document_id}, ${photo.caption}, ${photo.taken_at ?? new Date().toISOString()}, ${photo.gps_lat}, ${photo.gps_lng}, ${userId})
        RETURNING id`),
    );
    await tx.execute(sql`UPDATE dev_photo_uploads SET site_report_photo_id = ${ph.id} WHERE id = ${id} AND organization_id = ${orgId}`);
    return ph.id;
  });
  if (!res) return fail("Photo is already filed");
  await recordAuditEvent({ organizationId: orgId, actorUserId: userId, action: "dev_photo.attach_site_report", entityType: "dev_photo_upload", entityId: id, metadata: { siteReportId } });
  return { ok: true, photoId: res };
}

export async function attachInboxPhotoToPunchItem(orgId: string, userId: string | null, id: string, punchItemId: string, kind: "before" | "after" = "before"): Promise<Result<{ photoId: string }>> {
  if (!uuid.safeParse(id).success || !uuid.safeParse(punchItemId).success) return fail("Not found");
  const photo = await loadInbox(orgId, id);
  if (!photo || photo.target_kind !== "inbox" || photo.upload_status !== "uploaded" || !photo.document_id) return fail("Photo not found");
  if (photo.inbox_status !== "open") return fail("Photo is already filed");
  const db = requireDb();
  const [item] = rowsOf<{ project_id: string }>(
    await db.execute(sql`SELECT project_id FROM punch_items WHERE id = ${punchItemId} AND organization_id = ${orgId}`),
  );
  if (!item) return fail("Snag not found");
  if (item.project_id !== photo.project_id) return fail("That snag belongs to a different project");
  const res = await db.transaction(async (tx) => {
    const [c] = rowsOf<{ id: string }>(
      await tx.execute(sql`UPDATE dev_photo_uploads SET inbox_status = 'attached', attached_punch_item_id = ${punchItemId}, attached_by = ${userId}, attached_at = now()
                            WHERE id = ${id} AND organization_id = ${orgId} AND inbox_status = 'open' RETURNING id`),
    );
    if (!c) return null;
    const [ph] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO punch_item_photos (organization_id, punch_item_id, document_id, kind, caption, uploaded_by)
        VALUES (${orgId}, ${punchItemId}, ${photo.document_id}, ${kind}, ${photo.caption}, ${userId}) RETURNING id`),
    );
    return ph.id;
  });
  if (!res) return fail("Photo is already filed");
  await recordAuditEvent({ organizationId: orgId, actorUserId: userId, action: "dev_photo.attach_punch_item", entityType: "dev_photo_upload", entityId: id, metadata: { punchItemId, kind } });
  return { ok: true, photoId: res };
}

export async function discardInboxPhoto(orgId: string, userId: string | null, id: string): Promise<Result<object>> {
  if (!uuid.safeParse(id).success) return fail("Photo not found");
  const db = requireDb();
  const del = await db.transaction(async (tx) => {
    const [r] = rowsOf<{ id: string; document_id: string | null; storage_path: string }>(
      await tx.execute(sql`DELETE FROM dev_photo_uploads WHERE id = ${id} AND organization_id = ${orgId} AND target_kind = 'inbox' AND inbox_status = 'open'
                            RETURNING id, document_id, storage_path`),
    );
    if (!r) return null;
    if (r.document_id) await tx.execute(sql`DELETE FROM documents WHERE id = ${r.document_id} AND organization_id = ${orgId}`);
    return r;
  });
  if (!del) return fail("Photo not found or already filed");
  const admin = getSupabaseAdmin();
  if (admin) await admin.storage.from(DEV_PHOTO_BUCKET).remove([del.storage_path]).catch(() => undefined);
  await recordAuditEvent({ organizationId: orgId, actorUserId: userId, action: "dev_photo.discard", entityType: "dev_photo_upload", entityId: id, metadata: {} });
  return { ok: true };
}
