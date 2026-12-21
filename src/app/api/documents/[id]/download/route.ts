import { NextRequest, NextResponse } from "next/server";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requireInternalUser } from "@/features/auth/permissions";
import { getDocumentSignedUrl } from "@/features/storage/storage-service";
import { recordAuditEvent } from "@/features/audit/services";
import { getDb } from "@/lib/db/client";
import { documents } from "@/lib/db/schema/documents";
import { and, eq } from "drizzle-orm";

/**
 * Documents-app v1 — canonical download endpoint (INTERNAL OPERATORS ONLY).
 *
 * GET /api/documents/[id]/download
 *   → 302 redirect to a short-lived Supabase Storage signed URL.
 *
 * This endpoint is org-scoped (any active doc in the operator's org), which is
 * correct for internal operators but would be an IDOR for external portal
 * users, so it is gated to internal users. External portals have their own
 * per-entity scoped routes: /api/owner/documents/[id]/download,
 * /api/investor-portal/documents/[id]/download, /api/buyer-portal/documents/[id]/download.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // Operators only — external portal users use their per-entity scoped routes.
  try {
    await requireInternalUser();
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const user = await getCurrentAppUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  const { id } = await params;
  const result = await getDocumentSignedUrl(id, user.organizationId);
  if (!result.ok || !result.signedUrl) {
    return NextResponse.json(
      { error: result.error ?? "No file attached to this document yet." },
      { status: 404 },
    );
  }
  // Identity / KYC files: viewing an ID is audited (who, which document).
  const db = getDb();
  if (db && /^[0-9a-f-]{36}$/i.test(id)) {
    const [doc] = await db
      .select({ documentType: documents.documentType, entityType: documents.entityType, entityId: documents.entityId })
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.organizationId, user.organizationId)))
      .limit(1);
    if (doc && (doc.documentType === "kyc" || doc.documentType === "id_document")) {
      await recordAuditEvent({
        actorUserId: user.id,
        organizationId: user.organizationId,
        action: "identity_document.viewed",
        entityType: "document",
        entityId: id,
        metadata: { documentType: doc.documentType, subjectType: doc.entityType, subjectId: doc.entityId },
      });
    }
  }
  return NextResponse.redirect(result.signedUrl, { status: 302 });
}
