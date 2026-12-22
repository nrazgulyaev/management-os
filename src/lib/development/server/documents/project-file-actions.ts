"use server";

/**
 * Real file uploads for project documents and permit documents.
 *
 * Before: the project Documents tab asked for a hand-typed storage
 * bucket/path and the permit page for a raw `documents.id` UUID, so nobody
 * could actually attach a file. Now both use the signed-upload flow
 * (requestKbUploadAction → browser PUT → complete…Action here), the same one
 * drawings use, so files up to 50 MB bypass Vercel's 4.5 MB body limit.
 *
 * Both actions: internal user with document-manage rights, org from the
 * session, target re-verified in-org, the storage path re-verified to be one
 * the server issued for that target, audit-logged.
 */

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { documents } from "@/lib/db/schema/documents";
import { projectPermits, projectPermitDocuments } from "@/lib/db/schema/permits";
import { canManageEntity, requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import {
  registerUploadedFile,
  targetInOrg,
  uploadedFileSchema,
} from "../knowledge-base/kb-upload-server";
import { userFacing } from "@/lib/errors/user-error-pure";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const PROJECT_DOCUMENT_TYPES = [
  "contract",
  "invoice",
  "receipt",
  "photo",
  "statement",
  "kyc",
  "certificate",
  "permit",
  "drawing",
  "guide",
  "policy",
  "other",
] as const;

const VISIBILITIES = ["internal", "owner", "guest", "public"] as const;

const projectDocSchema = z.object({
  projectId: z.string().uuid(),
  slug: z.string().min(1).max(200),
  title: z.string().trim().min(1, "A title is required.").max(300),
  documentType: z.enum(PROJECT_DOCUMENT_TYPES),
  visibility: z.enum(VISIBILITIES).default("internal"),
  file: uploadedFileSchema,
});

export async function completeProjectDocumentUploadAction(
  input: z.input<typeof projectDocSchema>,
): Promise<Result<{ documentId: string }>> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  if (!(await canManageEntity("document"))) return { ok: false, error: "Not authorised." };
  const organizationId = await requireOrgId();
  const parsed = projectDocSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid document." };
  const d = parsed.data;
  if (!(await targetInOrg("project_document", d.projectId, organizationId))) {
    return { ok: false, error: "Project not found in your organization." };
  }

  const actorUserId = ctx.appUser?.id ?? null;
  const doc = await registerUploadedFile(
    organizationId,
    "project_document",
    d.projectId,
    d.file,
    d.title,
    actorUserId,
    {
      documentType: d.documentType,
      entityType: "project",
      entityId: d.projectId,
      visibility: d.visibility,
    },
  );
  if (!doc.ok) return doc;

  await recordAuditEvent({
    actorUserId,
    organizationId,
    action: "document.create",
    entityType: "document",
    entityId: doc.documentId,
    after: {
      entityType: "project",
      entityId: d.projectId,
      title: d.title,
      fileName: d.file.fileName,
      sizeBytes: d.file.sizeBytes,
    },
  });
  revalidatePath(`/development-os/projects/${d.slug}`);
  return { ok: true, documentId: doc.documentId };
});
}

const PERMIT_DOCUMENT_ROLES = [
  "application",
  "approval_letter",
  "permit_certificate",
  "drawing",
  "receipt",
  "correspondence",
  "other",
] as const;

const permitDocSchema = z.object({
  permitId: z.string().uuid(),
  slug: z.string().min(1).max(200),
  documentRole: z.enum(PERMIT_DOCUMENT_ROLES),
  title: z.string().trim().max(300).optional(),
  file: uploadedFileSchema,
});

/**
 * Upload a file for a permit. The document is indexed against the permit's
 * PROJECT (so it also shows in the project Documents tab) and linked to the
 * permit through project_permit_documents.
 */
export async function completePermitDocumentUploadAction(
  input: z.input<typeof permitDocSchema>,
): Promise<Result<{ documentId: string }>> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  if (!(await canManageEntity("document"))) return { ok: false, error: "Not authorised." };
  const organizationId = await requireOrgId();
  const parsed = permitDocSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid document." };
  const d = parsed.data;

  const db = requireDb();
  const [permit] = await db
    .select({
      id: projectPermits.id,
      projectId: projectPermits.projectId,
      label: projectPermits.permitLabel,
    })
    .from(projectPermits)
    .where(and(eq(projectPermits.id, d.permitId), eq(projectPermits.organizationId, organizationId)))
    .limit(1);
  if (!permit) return { ok: false, error: "Permit not found in your organization." };

  const roleLabel = d.documentRole.replace(/_/g, " ");
  const title = d.title || `${permit.label} — ${roleLabel}`;
  const actorUserId = ctx.appUser?.id ?? null;
  const doc = await registerUploadedFile(
    organizationId,
    "permit",
    d.permitId,
    d.file,
    title,
    actorUserId,
    {
      documentType: "permit",
      entityType: "project",
      entityId: permit.projectId,
      visibility: "internal",
    },
  );
  if (!doc.ok) return doc;

  try {
    await db
      .insert(projectPermitDocuments)
      .values({ permitId: permit.id, documentId: doc.documentId, documentRole: d.documentRole })
      .onConflictDoNothing();
  } catch (e) {
    // Keep things consistent: a permit file that failed to link is removed.
    await db
      .delete(documents)
      .where(and(eq(documents.id, doc.documentId), eq(documents.organizationId, organizationId)));
    throw e;
  }

  await recordAuditEvent({
    actorUserId,
    organizationId,
    action: "permit.document_uploaded",
    entityType: "project_permit",
    entityId: permit.id,
    after: {
      documentId: doc.documentId,
      documentRole: d.documentRole,
      fileName: d.file.fileName,
      sizeBytes: d.file.sizeBytes,
    },
  });
  revalidatePath(`/development-os/projects/${d.slug}/permits/${permit.id}`);
  revalidatePath(`/development-os/projects/${d.slug}`);
  return { ok: true, documentId: doc.documentId };
});
}
