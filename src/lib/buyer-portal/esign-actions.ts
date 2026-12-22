"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { resolveBuyerEnvelopeRef } from "@/lib/buyer-portal/esign";
import { readRequestCtx } from "@/lib/esign/request-ctx";
import { requestOtp, signByToken, verifyOtp } from "@/lib/development/server/esign/envelope-service";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Portal-initiated signing ceremony for a logged-in buyer. The org comes from
 * the buyer session; the envelope id is client-supplied, so it is re-checked
 * to be one of THIS buyer's envelopes before anything is read or written. The
 * same OTP + typed name + consent steps as the emailed link are required.
 * Public RPCs — async functions only.
 */

const idSchema = z.string().uuid();
const NOT_FOUND = { ok: false as const, error: "This signing request was not found." };

async function ref(envelopeId: string) {
  if (!idSchema.safeParse(envelopeId).success) return null;
  const session = await getBuyerSession();
  if (!session) return null;
  return resolveBuyerEnvelopeRef(session.buyerId, envelopeId);
}

export async function requestPortalSigningCode(envelopeId: string, channel: string) {
  return userFacing(async () => {
  const r = await ref(envelopeId);
  if (!r) return NOT_FOUND;
  const ch = channel === "whatsapp" ? "whatsapp" : "email";
  const res = await requestOtp(r, await readRequestCtx(), ch);
  if (!res.ok) {
    return { ok: false as const, error: res.error, retryInSeconds: "retryInSeconds" in res ? res.retryInSeconds : undefined };
  }
  return {
    ok: true as const,
    to: res.to,
    channel: res.channel,
    expiresMinutes: res.expiresMinutes,
    delivered: res.delivery.status === "sent",
    testMode: res.delivery.status === "dry_run",
    deliveryFailed: res.delivery.status === "failed",
  };
});
}

export async function verifyPortalSigningCode(envelopeId: string, code: string) {
  return userFacing(async () => {
  const r = await ref(envelopeId);
  if (!r) return NOT_FOUND;
  if (typeof code !== "string" || code.length > 32) return { ok: false as const, error: "Enter the 6-digit code." };
  const res = await verifyOtp(r, code, await readRequestCtx());
  return res.ok ? { ok: true as const } : { ok: false as const, error: res.error };
});
}

export async function submitPortalSignature(envelopeId: string, typedName: string, consent: boolean) {
  return userFacing(async () => {
  const r = await ref(envelopeId);
  if (!r) return NOT_FOUND;
  if (typeof typedName !== "string" || typedName.length > 400) return { ok: false as const, error: "Type your full legal name." };
  const res = await signByToken(r, { typedName, consent: consent === true }, await readRequestCtx());
  if (res.ok) {
    revalidatePath("/buyer-portal/contract");
    revalidatePath("/buyer-portal/documents");
  }
  return res.ok ? { ok: true as const } : { ok: false as const, error: res.error };
});
}
