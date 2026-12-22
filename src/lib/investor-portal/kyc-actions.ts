"use server";

/**
 * Investor-portal KYC + e-signature actions (Stage 10.7 Phase 4 #3).
 *
 * Every exported function here is a public RPC. The investor — and therefore
 * the organization — is resolved ONLY from the investor session; no client
 * supplied investor/org id is ever trusted. Commitment ownership is verified
 * in core (investor_id = session investor).
 *
 * Files: the server issues the storage path
 * (`org/{org}/investor_kyc/{investor}/{uuid}.{ext}`); on completion the path
 * is re-verified to be one we issued for THIS investor and the object must
 * exist in storage. Copy is deliberately "manual KYC review" / "typed-name
 * electronic signature" — there is no provider.
 */

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { investors } from "@/lib/db/schema/investor-capital";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getInvestorSession } from "@/lib/investor-portal/session";
import {
  KYC_BUCKET,
  KYC_UPLOAD_LABEL,
  KYC_UPLOAD_MAX_BYTES,
  KYC_UPLOAD_MIME_TYPES,
  isKycDocKind,
  kycExtension,
  kycPathPrefix,
} from "@/lib/investor-kyc/rules";
import {
  removeStagedKycDocumentCore,
  signCommitmentCore,
  stageKycDocumentCore,
  submitKycCore,
  type Actor,
  type CoreResult,
} from "@/lib/investor-kyc/core";
import { userFacing } from "@/lib/errors/user-error-pure";

async function resolveScope(): Promise<
  | { ok: true; investorId: string; organizationId: string; appUserId: string; email: string }
  | { ok: false; error: string }
> {
  const session = await getInvestorSession();
  if (!session) return { ok: false, error: "Not authenticated." };
  const db = requireDb();
  const [inv] = await db
    .select({ organizationId: investors.organizationId })
    .from(investors)
    .where(eq(investors.id, session.investorId))
    .limit(1);
  if (!inv) return { ok: false, error: "Not authenticated." };
  return {
    ok: true,
    investorId: session.investorId,
    organizationId: inv.organizationId,
    appUserId: session.appUserId,
    email: session.email,
  };
}

async function requestActor(userId: string | null): Promise<Actor> {
  const h = await headers();
  return {
    userId,
    ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: h.get("user-agent") ?? null,
  };
}

const requestUploadSchema = z.object({
  docKind: z.string().min(1).max(40),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().positive(),
});

export async function requestInvestorKycUploadAction(
  input: z.input<typeof requestUploadSchema>,
): Promise<CoreResult<{ signedUrl: string; path: string }>> {
  return userFacing(async () => {
  const scope = await resolveScope();
  if (!scope.ok) return scope;
  const parsed = requestUploadSchema.safeParse(input);
  if (!parsed.success || !isKycDocKind(parsed.data.docKind)) {
    return { ok: false, error: "Invalid upload." };
  }
  const { mimeType, sizeBytes } = parsed.data;
  if (!KYC_UPLOAD_MIME_TYPES.includes(mimeType)) {
    return { ok: false, error: `Unsupported file type (${mimeType}). Allowed: ${KYC_UPLOAD_LABEL}.` };
  }
  if (sizeBytes > KYC_UPLOAD_MAX_BYTES) {
    return { ok: false, error: "File is too large — the limit is 10 MB." };
  }
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "File storage is not configured." };
  const path = `${kycPathPrefix(scope.organizationId, scope.investorId)}${randomUUID()}.${kycExtension(mimeType)}`;
  const { data, error } = await admin.storage.from(KYC_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: "Could not start the upload. Try again." };
  return { ok: true, signedUrl: data.signedUrl, path };
});
}

const completeUploadSchema = z.object({
  docKind: z.string().min(1).max(40),
  path: z.string().min(1).max(500),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().positive(),
  /** Required for the ID / company-deed kinds (shared identity-document store). */
  identity: z
    .object({
      docType: z.string().max(30),
      country: z.string().max(2).optional().nullable(),
      expiryDate: z.string().max(10).optional().nullable(),
      /** Only ever stored masked (last 4). */
      documentNumber: z.string().max(40).optional().nullable(),
    })
    .optional(),
});

export async function completeInvestorKycUploadAction(
  input: z.input<typeof completeUploadSchema>,
): Promise<CoreResult<{ documentId: string }>> {
  return userFacing(async () => {
  const scope = await resolveScope();
  if (!scope.ok) return scope;
  const parsed = completeUploadSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid upload." };
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "File storage is not configured." };
  const { data: exists } = await admin.storage.from(KYC_BUCKET).exists(parsed.data.path);
  if (!exists) return { ok: false, error: "The file did not reach storage. Upload it again." };
  if ((parsed.data.docKind === "id_document" || parsed.data.docKind === "company_deed") && !parsed.data.identity) {
    return { ok: false, error: "Please choose the document type, country and expiry date." };
  }
  const res = await stageKycDocumentCore(requireDb(), {
    organizationId: scope.organizationId,
    investorId: scope.investorId,
    uploadedBy: scope.appUserId,
    ...parsed.data,
  });
  revalidatePath("/investor-portal/verification");
  return res;
});
}

export async function removeInvestorKycDocumentAction(input: {
  docKind: string;
}): Promise<CoreResult> {
  return userFacing(async () => {
  const scope = await resolveScope();
  if (!scope.ok) return scope;
  if (typeof input?.docKind !== "string" || !isKycDocKind(input.docKind)) {
    return { ok: false, error: "Unknown document type." };
  }
  const res = await removeStagedKycDocumentCore(requireDb(), {
    organizationId: scope.organizationId,
    investorId: scope.investorId,
    docKind: input.docKind,
  });
  revalidatePath("/investor-portal/verification");
  return res;
});
}

export async function submitInvestorKycAction(): Promise<CoreResult<{ submissionId: string }>> {
  return userFacing(async () => {
  const scope = await resolveScope();
  if (!scope.ok) return scope;
  const res = await submitKycCore(requireDb(), {
    organizationId: scope.organizationId,
    investorId: scope.investorId,
    actor: await requestActor(scope.appUserId),
  });
  revalidatePath("/investor-portal/verification");
  revalidatePath("/investor-portal/dashboard");
  return res;
});
}

const signSchema = z.object({
  commitmentId: z.string().uuid(),
  typedName: z.string().trim().min(2).max(160),
  consent: z.literal(true),
});

export async function signInvestorCommitmentAction(input: {
  commitmentId: string;
  typedName: string;
  consent: boolean;
}): Promise<CoreResult<{ agreementHash: string }>> {
  return userFacing(async () => {
  const scope = await resolveScope();
  if (!scope.ok) return scope;
  const parsed = signSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Please type your full legal name and tick the consent box." };
  }
  const res = await signCommitmentCore(requireDb(), {
    organizationId: scope.organizationId,
    investorId: scope.investorId,
    commitmentId: parsed.data.commitmentId,
    typedName: parsed.data.typedName,
    consent: parsed.data.consent,
    signerEmail: scope.email,
    actor: await requestActor(scope.appUserId),
  });
  if (!res.ok) return res;
  revalidatePath(`/investor-portal/commitments/${parsed.data.commitmentId}`);
  revalidatePath("/investor-portal/commitments");
  return { ok: true, agreementHash: res.agreementHash };
});
}
