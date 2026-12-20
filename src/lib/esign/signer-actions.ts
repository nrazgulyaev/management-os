"use server";

import { z } from "zod";
import { readRequestCtx } from "./request-ctx";
import { requestOtp, signByToken, verifyOtp } from "@/lib/development/server/esign/envelope-service";

/**
 * Signer-facing actions (public RPCs, no login). Everything is derived from the
 * secret link token: the envelope — and therefore the org and the document — is
 * found by the token's hash, so a signer can only ever touch their own envelope.
 */

const tokenSchema = z.string().min(20).max(200);

export async function requestSigningCode(token: string, channel: string = "email") {
  if (!tokenSchema.safeParse(token).success) return { ok: false as const, error: "This signing link is not valid." };
  const r = await requestOtp(token, await readRequestCtx(), channel === "whatsapp" ? "whatsapp" : "email");
  if (!r.ok) return { ok: false as const, error: r.error, retryInSeconds: "retryInSeconds" in r ? r.retryInSeconds : undefined };
  return {
    ok: true as const,
    to: r.to,
    channel: r.channel,
    expiresMinutes: r.expiresMinutes,
    delivered: r.delivery.status === "sent",
    testMode: r.delivery.status === "dry_run",
    deliveryFailed: r.delivery.status === "failed",
  };
}

export async function verifySigningCode(token: string, code: string) {
  if (!tokenSchema.safeParse(token).success) return { ok: false as const, error: "This signing link is not valid." };
  if (typeof code !== "string" || code.length > 32) return { ok: false as const, error: "Enter the 6-digit code." };
  const r = await verifyOtp(token, code, await readRequestCtx());
  return r.ok ? { ok: true as const } : { ok: false as const, error: r.error };
}

export async function submitSignature(token: string, typedName: string, consent: boolean) {
  if (!tokenSchema.safeParse(token).success) return { ok: false as const, error: "This signing link is not valid." };
  if (typeof typedName !== "string" || typedName.length > 400) return { ok: false as const, error: "Type your full legal name." };
  const r = await signByToken(token, { typedName, consent: consent === true }, await readRequestCtx());
  return r.ok ? { ok: true as const } : { ok: false as const, error: r.error };
}
