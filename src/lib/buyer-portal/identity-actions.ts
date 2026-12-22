"use server";

/**
 * Buyer-portal identity-document upload. Every export is a public RPC: the
 * buyer + org come ONLY from the buyer session (never from the client), the
 * subject id is the session buyer, and the file path is a server-issued
 * private-bucket path re-verified on completion.
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { buyers } from "@/lib/db/schema/buyers";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import {
  completeIdentityUploadCore,
  requestIdentityUploadCore,
} from "@/lib/identity-docs/core";
import { userFacing } from "@/lib/errors/user-error-pure";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const metaSchema = z.object({
  docType: z.string().max(30),
  country: z.string().max(2).optional().nullable(),
  expiryDate: z.string().max(10).optional().nullable(),
  documentNumber: z.string().max(40).optional().nullable(),
});

const requestSchema = z.object({
  slot: z.number().int().min(0).max(1),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().positive(),
  meta: metaSchema,
});

const completeSchema = requestSchema.extend({
  path: z.string().min(1).max(500),
  fileName: z.string().min(1).max(255),
});

/** Documents may be added/replaced only before submission or after a rejection. */
const EDITABLE_KYC = new Set(["not_started", "in_progress", "rejected"]);

async function scope(): Promise<Result<{ organizationId: string; buyerId: string; kycStatus: string }>> {
  const session = await getBuyerSession();
  if (!session) return { ok: false, error: "Not authenticated." };
  const [b] = await requireDb()
    .select({ organizationId: buyers.organizationId, kycStatus: buyers.kycStatus })
    .from(buyers)
    .where(eq(buyers.id, session.buyerId))
    .limit(1);
  if (!b) return { ok: false, error: "Not authenticated." };
  if (!EDITABLE_KYC.has(b.kycStatus)) {
    return {
      ok: false,
      error:
        b.kycStatus === "verified"
          ? "Your identity is already verified."
          : "Your documents are under review and cannot be changed right now.",
    };
  }
  return { ok: true, organizationId: b.organizationId, buyerId: session.buyerId, kycStatus: b.kycStatus };
}

export async function requestBuyerIdentityUploadAction(
  input: z.input<typeof requestSchema>,
): Promise<Result<{ signedUrl: string; path: string }>> {
  return userFacing(async () => {
  const sc = await scope();
  if (!sc.ok) return sc;
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid upload." };
  return requestIdentityUploadCore(requireDb(), {
    organizationId: sc.organizationId,
    subjectType: "buyer",
    subjectId: sc.buyerId,
    slot: parsed.data.slot,
    mimeType: parsed.data.mimeType,
    sizeBytes: parsed.data.sizeBytes,
    meta: parsed.data.meta,
  });
});
}

export async function completeBuyerIdentityUploadAction(
  input: z.input<typeof completeSchema>,
): Promise<Result<{ id: string }>> {
  return userFacing(async () => {
  const sc = await scope();
  if (!sc.ok) return sc;
  const parsed = completeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid upload." };
  const h = await headers();
  const db = requireDb();
  const res = await completeIdentityUploadCore(db, {
    organizationId: sc.organizationId,
    subjectType: "buyer",
    subjectId: sc.buyerId,
    slot: parsed.data.slot,
    mimeType: parsed.data.mimeType,
    sizeBytes: parsed.data.sizeBytes,
    meta: parsed.data.meta,
    path: parsed.data.path,
    fileName: parsed.data.fileName,
    uploadedBy: null,
    initialStatus: "uploaded",
    actor: {
      userId: null,
      channel: "buyer_portal",
      ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: h.get("user-agent") ?? null,
    },
  });
  if (res.ok && sc.kycStatus === "rejected") {
    // A replacement after a rejection re-opens the buyer's own record so they can re-submit.
    await db
      .update(buyers)
      .set({ kycStatus: "in_progress", updatedAt: new Date() })
      .where(
        and(
          eq(buyers.id, sc.buyerId),
          eq(buyers.organizationId, sc.organizationId),
          eq(buyers.kycStatus, "rejected"),
        ),
      );
  }
  revalidatePath("/buyer-portal/kyc");
  return res;
});
}
