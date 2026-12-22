"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { orgOfBooking, orgOfContact } from "@/lib/tenancy/row-owner";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requireInternalUser } from "@/features/auth/permissions";
import {
  uploadDocument,
  getDocumentSignedUrl,
  deleteDocument,
  type DocumentEntityType,
  type DocumentVisibility,
} from "./storage-service";

/**
 * STORAGE-1 — Server-action wrappers around storage-service.
 *
 * Upload and delete are staff-only; each action checks the caller and adds
 * revalidatePath() side effects. Authorization beyond "signed-in"
 * is delegated to callers (page-level role checks); the service
 * itself does NOT check role to keep cron + system jobs unblocked.
 */

interface ActionResult {
  ok: boolean;
  error?: string;
  documentId?: string;
  signedUrl?: string;
  storagePath?: string;
}

// These three are operator tools; portal users have their own per-entity
// download routes.
export async function uploadDocumentAction(formData: FormData): Promise<ActionResult> {
  await requireInternalUser();
  const user = await getCurrentAppUser();
  if (!user) return { ok: false, error: "Sign in required" };

  const file = formData.get("file");
  if (!(file instanceof File)) return { ok: false, error: "No file provided" };
  const entityType = formData.get("entityType") as DocumentEntityType | null;
  const entityId = formData.get("entityId") as string | null;
  const documentType = (formData.get("documentType") as string | null) ?? "other";
  const title = (formData.get("title") as string | null) ?? file.name;
  const visibility =
    (formData.get("visibility") as DocumentVisibility | null) ?? "operator_only";

  if (!entityType || !entityId) {
    return { ok: false, error: "entityType + entityId required" };
  }

  // This action serves the booking and contact screens; other records have
  // their own upload actions.
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  if ((entityType !== "booking" && entityType !== "contact") || !z.string().uuid().safeParse(entityId).success) {
    return { ok: false, error: "Documents cannot be attached here." };
  }
  const owner = entityType === "booking" ? orgOfBooking(sql`${entityId}::uuid`) : orgOfContact(sql`${entityId}::uuid`);
  const [target] = rowsOf<{ org: string | null }>(await db.execute(sql`select ${owner} as org`));
  if (target?.org !== user.organizationId) return { ok: false, error: "Record not found." };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await uploadDocument({
    organizationId: user.organizationId,
    entityType,
    entityId,
    documentType,
    title,
    fileName: file.name,
    mimeType: file.type || "application/octet-stream",
    bytes,
    visibility,
    uploadedBy: user.id,
  });
  if (result.ok) {
    revalidatePath("/dashboard");
    revalidatePath("/owner");
    revalidatePath("/investor-portal");
  }
  return result;
}

export async function getDocumentSignedUrlAction(
  documentId: string,
): Promise<ActionResult> {
  await requireInternalUser();
  const user = await getCurrentAppUser();
  if (!user) return { ok: false, error: "Sign in required" };
  const result = await getDocumentSignedUrl(documentId, user.organizationId);
  return result;
}

export async function deleteDocumentAction(documentId: string): Promise<ActionResult> {
  await requireInternalUser();
  const user = await getCurrentAppUser();
  if (!user) return { ok: false, error: "Sign in required" };
  const result = await deleteDocument(documentId, user.organizationId);
  if (result.ok) {
    revalidatePath("/dashboard");
    revalidatePath("/owner");
    revalidatePath("/investor-portal");
  }
  return result;
}
