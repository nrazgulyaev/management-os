import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { qualityStandards } from "@/lib/db/schema/method-quality";
import { documents } from "@/lib/db/schema/documents";
import { getStorageProvider } from "@/lib/storage";
import { requireOrgId } from "@/features/auth/require-org";

export async function listQualityStandards(filters?: {
  category?: string;
  activeOnly?: boolean;
}) {
  const db = requireDb();
  const organizationId = await requireOrgId();
  const conditions = [
    eq(qualityStandards.organizationId, organizationId),
  ] as Array<ReturnType<typeof eq>>;
  if (filters?.activeOnly !== false) {
    conditions.push(eq(qualityStandards.isActive, true));
  }
  if (filters?.category) {
    conditions.push(eq(qualityStandards.category, filters.category));
  }
  return db
    .select()
    .from(qualityStandards)
    .where(and(...conditions))
    .orderBy(asc(qualityStandards.standardCode));
}

export async function getQualityStandardByCode(code: string) {
  const db = requireDb();
  const organizationId = await requireOrgId();
  const [row] = await db
    .select()
    .from(qualityStandards)
    .where(
      and(
        eq(qualityStandards.standardCode, code),
        eq(qualityStandards.organizationId, organizationId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export interface QualityStandardPhoto {
  documentId: string;
  url: string | null;
  fileName: string | null;
}

/**
 * PROD-6 — signed thumbnails for a standard's reference photos. Only
 * documents in the caller's org are resolved; ids that don't resolve are
 * dropped rather than rendered as raw UUID fragments.
 */
export async function getQualityStandardPhotos(
  documentIds: string[],
): Promise<Map<string, QualityStandardPhoto>> {
  const out = new Map<string, QualityStandardPhoto>();
  if (documentIds.length === 0) return out;
  const db = requireDb();
  const organizationId = await requireOrgId();
  const rows = await db
    .select({
      id: documents.id,
      bucket: documents.storageBucket,
      path: documents.storagePath,
      fileName: documents.fileName,
    })
    .from(documents)
    .where(
      and(
        inArray(documents.id, documentIds),
        eq(documents.organizationId, organizationId),
        eq(documents.status, "active"),
      ),
    );
  const storage = getStorageProvider();
  await Promise.all(
    rows.map(async (r) => {
      const url =
        r.bucket && r.path && r.bucket !== "dry_run"
          ? await storage.createSignedUrl(r.bucket, r.path, { expirySeconds: 60 * 30 })
          : null;
      out.set(r.id, { documentId: r.id, url, fileName: r.fileName });
    }),
  );
  return out;
}
