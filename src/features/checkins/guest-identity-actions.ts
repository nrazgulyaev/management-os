"use server";

/**
 * Guest online check-in: passport / ID upload, one per adult. Public RPCs:
 * the booking + org are derived ONLY from the verified, rate-limited stay
 * token (never from the client), so a guest of booking A can neither upload
 * to nor read anything of booking B. Guests never receive a view URL - they
 * only see status; staff open files through the audited staff action.
 */

import { headers } from "next/headers";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { getStayByToken } from "@/features/guest-stays/services";
import { canAccessStayWithoutVerification } from "@/features/guest-stays/verification";
import { hashStayToken } from "@/features/guest-stays/token";
import { rateLimitStayTokenAccess } from "@/features/guest-stays/rate-limit";
import {
  completeIdentityUploadCore,
  listIdentityDocs,
  requestIdentityUploadCore,
  syncGuestPassportFlag,
} from "@/lib/identity-docs/core";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const metaSchema = z.object({
  docType: z.string().max(30),
  country: z.string().max(2).optional().nullable(),
  expiryDate: z.string().max(10).optional().nullable(),
  documentNumber: z.string().max(40).optional().nullable(),
});

const requestSchema = z.object({
  token: z.string().min(16).max(200),
  slot: z.number().int().min(0).max(29),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().positive(),
  meta: metaSchema,
});

const completeSchema = requestSchema.extend({
  path: z.string().min(1).max(500),
  fileName: z.string().min(1).max(255),
});

async function guestScope(
  token: string,
  slot: number,
): Promise<Result<{ organizationId: string; bookingId: string; ip: string | null; ua: string | null }>> {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const rl = await rateLimitStayTokenAccess({ tokenPrefix: token.slice(0, 8), ip });
  if (!rl.allowed) return { ok: false, error: "Too many attempts. Try again shortly." };
  const resolved = await getStayByToken(token);
  if (!resolved.ok) return { ok: false, error: "Stay not found." };
  const access = await canAccessStayWithoutVerification({ tokenHash: hashStayToken(token) });
  if (!access.allowed) return { ok: false, error: "Please verify your identity first." };
  const { organizationId, bookingId } = resolved.stay;
  const docs = await listIdentityDocs(requireDb(), organizationId, "guest", bookingId);
  const cur = docs.find((d) => d.slot === slot);
  if (cur?.effectiveStatus === "verified") {
    return { ok: false, error: "This ID is already verified by the villa team." };
  }
  return { ok: true, organizationId, bookingId, ip, ua: h.get("user-agent") ?? null };
}

export async function requestGuestIdentityUploadAction(
  input: z.input<typeof requestSchema>,
): Promise<Result<{ signedUrl: string; path: string }>> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid upload." };
  const sc = await guestScope(parsed.data.token, parsed.data.slot);
  if (!sc.ok) return sc;
  return requestIdentityUploadCore(requireDb(), {
    organizationId: sc.organizationId,
    subjectType: "guest",
    subjectId: sc.bookingId,
    slot: parsed.data.slot,
    mimeType: parsed.data.mimeType,
    sizeBytes: parsed.data.sizeBytes,
    meta: parsed.data.meta,
  });
}

export async function completeGuestIdentityUploadAction(
  input: z.input<typeof completeSchema>,
): Promise<Result<{ id: string }>> {
  const parsed = completeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid upload." };
  const sc = await guestScope(parsed.data.token, parsed.data.slot);
  if (!sc.ok) return sc;
  const db = requireDb();
  const res = await completeIdentityUploadCore(db, {
    organizationId: sc.organizationId,
    subjectType: "guest",
    subjectId: sc.bookingId,
    slot: parsed.data.slot,
    mimeType: parsed.data.mimeType,
    sizeBytes: parsed.data.sizeBytes,
    meta: parsed.data.meta,
    path: parsed.data.path,
    fileName: parsed.data.fileName,
    uploadedBy: null,
    initialStatus: "submitted",
    actor: { userId: null, channel: "guest_stay", ipAddress: sc.ip, userAgent: sc.ua },
  });
  if (res.ok) await syncGuestPassportFlag(db, sc.organizationId, sc.bookingId);
  return res;
}
