import "server-only";

import { and, asc, eq, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireDb } from "@/lib/db/client";
import {
  projectPermits,
  projectPermitDocuments,
} from "@/lib/db/schema/permits";
import { projects } from "@/lib/db/schema/projects";
import { documents } from "@/lib/db/schema/documents";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";

/**
 * Permit lifecycle actions. Status transitions are enforced loosely —
 * any operator-initiated transition is allowed, but the migration
 * CHECK enumerates the legal states.
 */

const createSchema = z.object({
  projectId: z.string().uuid(),
  permitType: z.enum([
    "pbg",
    "slf",
    "building_license",
    "environmental",
    "zoning_change",
    "business_license",
    "construction_permit",
    "utility_connection",
    "land_use_change",
    "custom",
  ]),
  permitLabel: z.string().min(1).max(300),
  status: z
    .enum([
      "planned",
      "preparing",
      "submitted",
      "under_review",
      "approved",
      "rejected",
      "expired",
      "renewed",
      "cancelled",
    ])
    .default("planned"),
  targetApprovalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  permitNumber: z.string().max(200).optional(),
  issuingAuthority: z.string().max(200).optional(),
  responsiblePerson: z.string().max(200).optional(),
  notes: z.string().max(2000).optional(),
});

export async function createPermit(
  input: z.input<typeof createSchema>,
): Promise<{ id: string }> {
  const parsed = createSchema.parse(input);
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  const [row] = await db
    .insert(projectPermits)
    .values({
      organizationId,
      projectId: parsed.projectId,
      permitType: parsed.permitType,
      permitLabel: parsed.permitLabel,
      status: parsed.status,
      targetApprovalDate: parsed.targetApprovalDate ?? null,
      expiresAt: parsed.expiresAt ?? null,
      permitNumber: parsed.permitNumber ?? null,
      issuingAuthority: parsed.issuingAuthority ?? null,
      responsiblePerson: parsed.responsiblePerson ?? null,
      notes: parsed.notes ?? null,
    })
    .returning({ id: projectPermits.id });
  await revalidatePermits(parsed.projectId);
  return { id: row.id };
}

const transitionSchema = z.object({
  permitId: z.string().uuid(),
  newStatus: z.enum([
    "planned",
    "preparing",
    "submitted",
    "under_review",
    "approved",
    "rejected",
    "expired",
    "renewed",
    "cancelled",
  ]),
  receivedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  rejectionReason: z.string().max(2000).optional(),
});

export async function transitionPermitStatus(
  input: z.input<typeof transitionSchema>,
): Promise<{ ok: true }> {
  const parsed = transitionSchema.parse(input);
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  await db
    .update(projectPermits)
    .set({
      status: parsed.newStatus,
      receivedAt: parsed.receivedAt ?? null,
      expiresAt: parsed.expiresAt ?? null,
      rejectionReason: parsed.rejectionReason ?? null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(projectPermits.id, parsed.permitId),
        eq(projectPermits.organizationId, organizationId),
      ),
    );
  return { ok: true };
}

const attachDocSchema = z.object({
  permitId: z.string().uuid(),
  documentId: z.string().uuid(),
  documentRole: z.string().max(100).optional(),
});

export async function attachPermitDocument(
  input: z.input<typeof attachDocSchema>,
): Promise<{ ok: true }> {
  const parsed = attachDocSchema.parse(input);
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();

  // TENANCY — the join table has no org column, so isolation is enforced on
  // BOTH foreign keys: the permit and the document must each belong to the
  // caller's org before linking them.
  const [permit] = await db
    .select({ id: projectPermits.id })
    .from(projectPermits)
    .where(
      and(
        eq(projectPermits.id, parsed.permitId),
        eq(projectPermits.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!permit) throw new Error("Permit not found");

  const [doc] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.id, parsed.documentId),
        eq(documents.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!doc) throw new Error("Document not found");

  await db
    .insert(projectPermitDocuments)
    .values({
      permitId: parsed.permitId,
      documentId: parsed.documentId,
      documentRole: parsed.documentRole ?? null,
    })
    .onConflictDoNothing();
  return { ok: true };
}

// =========================================================================
// Read-side queries
// =========================================================================

export async function listPermitsByProject(projectId: string) {
  const db = requireDb();
  // TENANCY — scope to the caller's org (in addition to project_id).
  const organizationId = await requireOrgId();
  return await db
    .select()
    .from(projectPermits)
    .where(
      and(
        eq(projectPermits.organizationId, organizationId),
        eq(projectPermits.projectId, projectId),
      ),
    )
    .orderBy(asc(projectPermits.permitType));
}

export async function listExpiringPermits(daysAhead: number) {
  const db = requireDb();
  // TENANCY — scope to the caller's org so it cannot list every org's
  // expiring permits. No cron/job caller exists today; all callers are tenant
  // request paths, so a hard requireOrgId() is correct.
  const organizationId = await requireOrgId();
  const cutoff = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return await db
    .select()
    .from(projectPermits)
    .where(
      and(
        eq(projectPermits.organizationId, organizationId),
        sql`${projectPermits.expiresAt} IS NOT NULL`,
        lte(projectPermits.expiresAt, cutoff.toISOString().slice(0, 10)),
        sql`${projectPermits.status} NOT IN ('rejected','cancelled','expired')`,
      ),
    )
    .orderBy(asc(projectPermits.expiresAt));
}

export async function getPermit(permitId: string) {
  const db = requireDb();
  // TENANCY — scope the detail read to the caller's org.
  const organizationId = await requireOrgId();
  const [row] = await db
    .select()
    .from(projectPermits)
    .where(
      and(
        eq(projectPermits.organizationId, organizationId),
        eq(projectPermits.id, permitId),
      ),
    )
    .limit(1);
  if (!row) return null;
  // Join the document itself (org-scoped) so the page shows a title and an
  // Open link instead of a bare UUID; archived documents drop out.
  const docs = await db
    .select({
      id: projectPermitDocuments.id,
      documentId: projectPermitDocuments.documentId,
      documentRole: projectPermitDocuments.documentRole,
      title: documents.title,
      fileName: documents.fileName,
      hasFile: sql<boolean>`(${documents.storagePath} IS NOT NULL AND ${documents.storagePath} <> '')`,
    })
    .from(projectPermitDocuments)
    .innerJoin(documents, eq(documents.id, projectPermitDocuments.documentId))
    .where(
      and(
        eq(projectPermitDocuments.permitId, permitId),
        eq(documents.organizationId, organizationId),
        eq(documents.status, "active"),
      ),
    );
  // Project documents that could be linked to this permit (not yet linked).
  const linked = new Set(docs.map((d) => d.documentId));
  const projectDocs = (
    await db
      .select({ id: documents.id, title: documents.title })
      .from(documents)
      .where(
        and(
          eq(documents.organizationId, organizationId),
          eq(documents.entityType, "project"),
          eq(documents.entityId, row.projectId),
          eq(documents.status, "active"),
        ),
      )
      .orderBy(asc(documents.title))
      .limit(200)
  ).filter((d) => !linked.has(d.id));
  return { permit: row, documents: docs, linkableDocuments: projectDocs };
}

async function revalidatePermits(projectId: string): Promise<void> {
  const db = requireDb();
  const [p] = await db
    .select({ slug: projects.slug })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (p) revalidatePath(`/development-os/projects/${p.slug}/permits`);
}
