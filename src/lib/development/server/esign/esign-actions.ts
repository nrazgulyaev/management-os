"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { createEnvelope, createInvestorEnvelope, revokeEnvelope } from "./envelope-service";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Internal (operator) e-sign actions. Org comes ONLY from the session; the
 * contract group / envelope ids are re-checked against that org in the service.
 * Public RPCs — keep this file to async functions only.
 */

const sendSchema = z.object({
  contractGroupId: z.string().uuid(),
  signerName: z.string().trim().min(2).max(160),
  signerEmail: z.string().trim().email().max(254),
});

export type SendForSignatureResult =
  | { ok: true; envelopeId: string; url: string; delivery: "sent" | "dry_run" | "failed"; deliveryError?: string }
  | { ok: false; error: string };

export async function sendBuyerContractForSignature(input: {
  contractGroupId: string;
  signerName: string;
  signerEmail: string;
}): Promise<SendForSignatureResult> {
  return userFacing(async () => {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Enter the signer's full name and a valid email address." };
  const r = await createEnvelope({
    organizationId,
    actorUserId: user.appUser?.id ?? null,
    ...parsed.data,
  });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(`/development-os/contracts/${parsed.data.contractGroupId}`);
  return {
    ok: true,
    envelopeId: r.envelopeId,
    url: r.url,
    delivery: r.delivery.status,
    deliveryError: r.delivery.status === "failed" ? r.delivery.reason : undefined,
  };
});
}

export async function revokeBuyerSignatureEnvelope(input: {
  envelopeId: string;
  contractGroupId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return userFacing(async () => {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = z
    .object({ envelopeId: z.string().uuid(), contractGroupId: z.string().uuid() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };
  const r = await revokeEnvelope({
    organizationId,
    actorUserId: user.appUser?.id ?? null,
    envelopeId: parsed.data.envelopeId,
  });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(`/development-os/contracts/${parsed.data.contractGroupId}`);
  return { ok: true };
});
}

// ---- investor subscription / commitment documents (migration 0230) ----------

const sendInvestorSchema = z.object({
  commitmentId: z.string().uuid(),
  signerName: z.string().trim().min(2).max(160),
  signerEmail: z.string().trim().email().max(254),
});

/**
 * Sends an investor's subscription / commitment document for e-signature. The
 * investor is resolved SERVER-SIDE from the commitment inside the caller's org;
 * the client supplies only the commitment id + signer name/email.
 */
export async function sendInvestorCommitmentForSignature(input: {
  commitmentId: string;
  signerName: string;
  signerEmail: string;
}): Promise<SendForSignatureResult> {
  return userFacing(async () => {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = sendInvestorSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Enter the signer's full name and a valid email address." };
  const r = await createInvestorEnvelope({
    organizationId,
    actorUserId: user.appUser?.id ?? null,
    ...parsed.data,
  });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(`/development-os/commitments/${parsed.data.commitmentId}`);
  revalidatePath("/investor-portal/commitments");
  return {
    ok: true,
    envelopeId: r.envelopeId,
    url: r.url,
    delivery: r.delivery.status,
    deliveryError: r.delivery.status === "failed" ? r.delivery.reason : undefined,
  };
});
}

export async function revokeInvestorSignatureEnvelope(input: {
  envelopeId: string;
  commitmentId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return userFacing(async () => {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = z.object({ envelopeId: z.string().uuid(), commitmentId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };
  const r = await revokeEnvelope({
    organizationId,
    actorUserId: user.appUser?.id ?? null,
    envelopeId: parsed.data.envelopeId,
    subjectId: parsed.data.commitmentId,
  });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(`/development-os/commitments/${parsed.data.commitmentId}`);
  revalidatePath("/investor-portal/commitments");
  return { ok: true };
});
}
