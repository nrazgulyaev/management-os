"use server";

/**
 * PROD-6 — file uploads for the Dev OS knowledge base.
 *
 * Before: drawings took a pasted `documents.id` UUID ("already-uploaded
 * file") although no Dev OS surface could upload one — prod held 0 files —
 * and quality standards had no way to attach reference photos.
 *
 * Flow (same shape as the proven task-attachment uploader, so files larger
 * than Vercel's 4.5 MB request limit go straight to Supabase Storage):
 *   1. requestKbUploadAction — internal user + org; verifies the target row
 *      belongs to the caller's org; validates type/size; returns a one-shot
 *      signed upload URL for a SERVER-generated path
 *      `org/{orgId}/{target}/{targetId}/{uuid}.{ext}`.
 *   2. Browser PUTs the bytes to that URL.
 *   3. complete…Action — re-verifies org + that the path is inside the
 *      caller's target prefix + that the object exists, then writes the
 *      `documents` row and attaches it (drawing revision / QS photo).
 */

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { documents } from "@/lib/db/schema/documents";
import { drawings, drawingRevisions } from "@/lib/db/schema/drawings";
import { qualityStandards } from "@/lib/db/schema/method-quality";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { isUniqueViolation } from "@/lib/db/errors";
import {
  KB_BUCKET,
  KB_UPLOAD_RULES,
  kbExtension,
  kbPathPrefix,
  type KbUploadTarget,
} from "@/lib/development/knowledge-base/kb-upload-rules";

export type KbActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const requestSchema = z.object({
  target: z.enum(["drawing", "quality_standard"]),
  targetId: z.string().uuid(),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().positive(),
});

async function targetInOrg(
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
  const [row] = await db
    .select({ id: qualityStandards.id })
    .from(qualityStandards)
    .where(and(eq(qualityStandards.id, targetId), eq(qualityStandards.organizationId, organizationId)))
    .limit(1);
  return Boolean(row);
}

export async function requestKbUploadAction(
  input: z.input<typeof requestSchema>,
): Promise<KbActionResult<{ signedUrl: string; path: string }>> {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid upload" };
  const { target, targetId, mimeType, sizeBytes } = parsed.data;
  const rules = KB_UPLOAD_RULES[target];
  if (!rules.mimeTypes.includes(mimeType)) {
    return { ok: false, error: `Unsupported file type (${mimeType || "unknown"}). Allowed: ${rules.label}.` };
  }
  if (sizeBytes > rules.maxBytes) {
    return { ok: false, error: `File is too large — the limit is ${Math.round(rules.maxBytes / 1048576)} MB.` };
  }
  if (!(await targetInOrg(target, targetId, organizationId))) {
    return { ok: false, error: "Not found in your organization." };
  }
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "File storage is not configured." };

  const path = `${kbPathPrefix(organizationId, target, targetId)}${randomUUID()}.${kbExtension(mimeType)}`;
  const { data, error } = await admin.storage.from(KB_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: "Could not start the upload. Try again." };
  return { ok: true, signedUrl: data.signedUrl, path };
}

const uploadedFileSchema = z.object({
  path: z.string().min(1).max(500),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().positive(),
});

/** Verify a client-reported upload and record it as a `documents` row. */
async function registerUploadedFile(
  organizationId: string,
  target: KbUploadTarget,
  targetId: string,
  file: z.infer<typeof uploadedFileSchema>,
  title: string,
  uploadedBy: string | null,
): Promise<KbActionResult<{ documentId: string }>> {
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

  const db = requireDb();
  try {
    const [doc] = await db
      .insert(documents)
      .values({
        organizationId,
        title,
        documentType: target === "drawing" ? "drawing" : "photo",
        entityType: target,
        entityId: targetId,
        storageBucket: KB_BUCKET,
        storagePath: file.path,
        fileName: file.fileName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        visibility: "operator_only",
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

const drawingRevisionUploadSchema = z.object({
  drawingId: z.string().uuid(),
  revisionLabel: z.string().trim().min(1, "Revision label is required").max(20),
  revisionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  revisionReason: z.string().max(2000).nullable().optional(),
  file: uploadedFileSchema,
});

export async function completeDrawingRevisionUploadAction(
  input: z.input<typeof drawingRevisionUploadSchema>,
): Promise<KbActionResult<{ revisionId: string }>> {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = drawingRevisionUploadSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid revision" };
  const d = parsed.data;
  const db = requireDb();
  const [drawing] = await db
    .select({ id: drawings.id, code: drawings.drawingCode })
    .from(drawings)
    .where(and(eq(drawings.id, d.drawingId), eq(drawings.organizationId, organizationId)))
    .limit(1);
  if (!drawing) return { ok: false, error: "Drawing not found in your organization." };

  const doc = await registerUploadedFile(
    organizationId,
    "drawing",
    d.drawingId,
    d.file,
    `${drawing.code} rev ${d.revisionLabel}`,
    ctx.appUser?.id ?? null,
  );
  if (!doc.ok) return doc;

  let revisionId: string;
  try {
    const [rev] = await db
      .insert(drawingRevisions)
      .values({
        organizationId,
        drawingId: d.drawingId,
        revisionLabel: d.revisionLabel,
        revisionDate: d.revisionDate || new Date().toISOString().slice(0, 10),
        revisionReason: d.revisionReason?.trim() || null,
        documentId: doc.documentId,
        status: "draft",
      })
      .returning({ id: drawingRevisions.id });
    revisionId = rev!.id;
  } catch (e) {
    // Keep the register consistent: a document without its revision is orphaned.
    await db.delete(documents).where(and(eq(documents.id, doc.documentId), eq(documents.organizationId, organizationId)));
    if (isUniqueViolation(e)) return { ok: false, error: `Revision "${d.revisionLabel}" already exists for this drawing.` };
    throw e;
  }

  await recordAuditEvent({
    actorUserId: ctx.appUser?.id ?? null,
    organizationId,
    action: "drawings.revision_uploaded",
    entityType: "drawing_revision",
    entityId: revisionId,
    after: { drawingId: d.drawingId, revisionLabel: d.revisionLabel, documentId: doc.documentId, sizeBytes: d.file.sizeBytes },
  });
  revalidatePath(`/development-os/drawings/${encodeURIComponent(drawing.code)}`);
  return { ok: true, revisionId };
}

const qsPhotoSchema = z.object({
  standardId: z.string().uuid(),
  kind: z.enum(["acceptable", "unacceptable"]),
  file: uploadedFileSchema,
});

export async function completeQualityStandardPhotoUploadAction(
  input: z.input<typeof qsPhotoSchema>,
): Promise<KbActionResult<{ documentId: string }>> {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = qsPhotoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid photo" };
  const d = parsed.data;
  const db = requireDb();
  const [qs] = await db
    .select({ id: qualityStandards.id, code: qualityStandards.standardCode })
    .from(qualityStandards)
    .where(and(eq(qualityStandards.id, d.standardId), eq(qualityStandards.organizationId, organizationId)))
    .limit(1);
  if (!qs) return { ok: false, error: "Quality standard not found in your organization." };

  const doc = await registerUploadedFile(
    organizationId,
    "quality_standard",
    d.standardId,
    d.file,
    `${qs.code} — ${d.kind} reference`,
    ctx.appUser?.id ?? null,
  );
  if (!doc.ok) return doc;

  const column =
    d.kind === "acceptable"
      ? qualityStandards.referencePhotosAcceptable
      : qualityStandards.referencePhotosUnacceptable;
  await db
    .update(qualityStandards)
    .set(
      d.kind === "acceptable"
        ? { referencePhotosAcceptable: sql`array_append(${column}, ${doc.documentId}::uuid)` }
        : { referencePhotosUnacceptable: sql`array_append(${column}, ${doc.documentId}::uuid)` },
    )
    .where(and(eq(qualityStandards.id, d.standardId), eq(qualityStandards.organizationId, organizationId)));

  revalidatePath(`/development-os/quality-standards/${encodeURIComponent(qs.code)}`);
  return { ok: true, documentId: doc.documentId };
}

export async function removeQualityStandardPhotoAction(input: {
  standardId: string;
  documentId: string;
}): Promise<KbActionResult> {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = z.object({ standardId: z.string().uuid(), documentId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid photo" };
  const db = requireDb();
  const [qs] = await db
    .update(qualityStandards)
    .set({
      referencePhotosAcceptable: sql`array_remove(${qualityStandards.referencePhotosAcceptable}, ${parsed.data.documentId}::uuid)`,
      referencePhotosUnacceptable: sql`array_remove(${qualityStandards.referencePhotosUnacceptable}, ${parsed.data.documentId}::uuid)`,
    })
    .where(and(eq(qualityStandards.id, parsed.data.standardId), eq(qualityStandards.organizationId, organizationId)))
    .returning({ code: qualityStandards.standardCode });
  if (!qs) return { ok: false, error: "Quality standard not found in your organization." };
  await db
    .update(documents)
    .set({ status: "archived", updatedAt: new Date() })
    .where(and(eq(documents.id, parsed.data.documentId), eq(documents.organizationId, organizationId)));
  revalidatePath(`/development-os/quality-standards/${encodeURIComponent(qs.code)}`);
  return { ok: true };
}
