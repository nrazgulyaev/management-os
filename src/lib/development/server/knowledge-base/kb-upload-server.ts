import "server-only";

/**
 * Internal helpers for the signed-upload flow (NOT a "use server" module —
 * nothing here is callable from the browser). Shared by the knowledge-base
 * actions (drawings, quality-standard photos) and the project / permit
 * document actions.
 */

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { documents } from "@/lib/db/schema/documents";
import { drawings } from "@/lib/db/schema/drawings";
import { qualityStandards } from "@/lib/db/schema/method-quality";
import { projects } from "@/lib/db/schema/projects";
import { projectPermits } from "@/lib/db/schema/permits";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { isUniqueViolation } from "@/lib/db/errors";
import {
  KB_BUCKET,
  KB_UPLOAD_RULES,
  kbPathPrefix,
  type KbUploadTarget,
} from "@/lib/development/knowledge-base/kb-upload-rules";

export type UploadResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export const uploadedFileSchema = z.object({
  path: z.string().min(1).max(500),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().positive(),
});
export type UploadedFile = z.infer<typeof uploadedFileSchema>;

/** True when the upload target row exists in the caller's org. */
export async function targetInOrg(
  target: KbUploadTarget,
  targetId: string,
  organizationId: string,
): Promise<boolean> {
  const db = requireDb();
  if (target === "drawing") {
    const [row] = await db
      .select({ id: drawings.id })
      .from(drawings)
      .where(and(eq(drawings.id, targetId), eq(drawings.organizationId, organizationId)))
      .limit(1);
    return Boolean(row);
  }
  if (target === "quality_standard") {
    const [row] = await db
      .select({ id: qualityStandards.id })
      .from(qualityStandards)
      .where(and(eq(qualityStandards.id, targetId), eq(qualityStandards.organizationId, organizationId)))
      .limit(1);
    return Boolean(row);
  }
  if (target === "project_document") {
    const [row] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, targetId), eq(projects.organizationId, organizationId)))
      .limit(1);
    return Boolean(row);
  }
  const [row] = await db
    .select({ id: projectPermits.id })
    .from(projectPermits)
    .where(and(eq(projectPermits.id, targetId), eq(projectPermits.organizationId, organizationId)))
    .limit(1);
  return Boolean(row);
}

export interface RegisterOptions {
  /** documents.document_type; defaults per KB target. */
  documentType?: string;
  /** documents.entity_type / entity_id; default = the upload target itself. */
  entityType?: string;
  entityId?: string;
  /** documents.visibility; default operator_only. */
  visibility?: string;
}

/** Verify a client-reported upload and record it as a `documents` row. */
export async function registerUploadedFile(
  organizationId: string,
  target: KbUploadTarget,
  targetId: string,
  file: UploadedFile,
  title: string,
  uploadedBy: string | null,
  options: RegisterOptions = {},
): Promise<UploadResult<{ documentId: string }>> {
  const rules = KB_UPLOAD_RULES[target];
  // The path came back from the client: it must be one WE issued for this
  // org + target (prefix + server uuid shape), never an arbitrary object.
  const prefix = kbPathPrefix(organizationId, target, targetId);
  const rest = file.path.startsWith(prefix) ? file.path.slice(prefix.length) : "";
  if (!/^[0-9a-f-]{36}\.[a-z0-9]{2,5}$/.test(rest)) return { ok: false, error: "Upload not recognised." };
  if (!rules.mimeTypes.includes(file.mimeType) || file.sizeBytes > rules.maxBytes) {
    return { ok: false, error: "Upload not recognised." };
  }
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "File storage is not configured." };
  const { data: exists } = await admin.storage.from(KB_BUCKET).exists(file.path);
  if (!exists) return { ok: false, error: "The file did not reach storage. Upload it again." };

  const visibility = options.visibility ?? "operator_only";
  const db = requireDb();
  try {
    const [doc] = await db
      .insert(documents)
      .values({
        organizationId,
        title,
        documentType: options.documentType ?? (target === "drawing" ? "drawing" : "photo"),
        entityType: options.entityType ?? target,
        entityId: options.entityId ?? targetId,
        storageBucket: KB_BUCKET,
        storagePath: file.path,
        fileName: file.fileName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        visibility,
        visibleToOwner: visibility === "owner" || visibility === "public",
        status: "active",
        uploadedBy,
      })
      .returning({ id: documents.id });
    return { ok: true, documentId: doc!.id };
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: "This file was already attached." };
    throw e;
  }
}
