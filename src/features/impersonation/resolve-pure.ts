/**
 * Stage 10.7 Phase 4 #6 — pure decision core for "is this request an active
 * impersonation?". All inputs injected so every fail-closed branch is unit
 * testable without cookies / DB / Next.
 *
 * ALL of these must hold, re-evaluated on EVERY request:
 *   1. PLATFORM_IMPERSONATION_ENABLED is on and a signing secret exists
 *   2. the cookie's HMAC verifies and it is unexpired (<= 60 min)
 *   3. the REAL logged-in user (not the cookie) is the operator the token was
 *      minted for (aid === appUser.id) and holds the super_admin role
 *   4. that user's email is CURRENTLY on PLATFORM_ADMIN_EMAILS or
 *      PLATFORM_SUPPORT_EMAILS (revoking an allowlist entry kills sessions)
 *   5. the server-side session row exists, matches operator + org, is not
 *      ended and not expired
 * Anything else → null: the caller sees their OWN org, exactly as if no
 * cookie had been presented.
 */

import type { CurrentUserContext } from "@/features/auth/permission-matrix";
import { platformTierIn, type PlatformTier } from "@/features/auth/require-super-admin-pure";
import { verifyImpersonationToken } from "./token-pure";
import { READ_ONLY_DIGEST } from "../../lib/errors/digests";

export interface ImpersonationSessionRow {
  id: string;
  adminUserId: string;
  organizationId: string;
  endedAt: Date | null;
  expiresAt: Date;
}

export interface ActiveImpersonation {
  sessionId: string;
  organizationId: string;
  organizationCode: string;
  adminUserId: string;
  operatorEmail: string;
  tier: PlatformTier;
  expiresAt: Date;
}

export interface ResolveImpersonationInput {
  enabled: boolean;
  secret: string | null;
  token: string | null | undefined;
  /** The UN-overlaid context of the real logged-in user. */
  base: Pick<CurrentUserContext, "mode" | "appUser" | "isSuperAdmin">;
  adminEmailsRaw: string | null | undefined;
  supportEmailsRaw: string | null | undefined;
  loadSession: (sessionId: string) => Promise<ImpersonationSessionRow | null>;
  nowMs?: number;
}

export async function resolveImpersonation(
  input: ResolveImpersonationInput,
): Promise<ActiveImpersonation | null> {
  const nowMs = input.nowMs ?? Date.now();
  if (!input.enabled || !input.secret || !input.token) return null;
  if (input.base.mode !== "live" || !input.base.appUser) return null;
  // Operator must hold the super_admin role AND be on an allowlist now.
  if (!input.base.isSuperAdmin) return null;
  const tier = platformTierIn(
    input.base.appUser.email,
    input.adminEmailsRaw,
    input.supportEmailsRaw,
  );
  if (!tier) return null;

  const payload = await verifyImpersonationToken(input.token, input.secret, nowMs);
  if (!payload) return null;
  if (payload.aid !== input.base.appUser.id) return null;

  const row = await input.loadSession(payload.sid);
  if (!row) return null;
  if (row.adminUserId !== payload.aid || row.organizationId !== payload.oid) return null;
  if (row.endedAt) return null;
  if (row.expiresAt.getTime() <= nowMs) return null;

  return {
    sessionId: row.id,
    organizationId: row.organizationId,
    organizationCode: payload.oc,
    adminUserId: row.adminUserId,
    operatorEmail: input.base.appUser.email,
    tier,
    expiresAt: row.expiresAt,
  };
}

/** Apply the active impersonation to a base context (pure). */
export function overlayImpersonation(
  base: CurrentUserContext,
  active: ActiveImpersonation | null,
): CurrentUserContext {
  if (!active || !base.appUser) return base;
  return {
    ...base,
    appUser: { ...base.appUser, organizationId: active.organizationId },
    impersonation: {
      sessionId: active.sessionId,
      organizationId: active.organizationId,
      organizationCode: active.organizationCode,
      adminUserId: active.adminUserId,
      tier: active.tier,
      readOnly: true,
    },
  };
}

export class ImpersonationReadOnlyError extends Error {
  readonly code = "IMPERSONATION_READ_ONLY";
  readonly digest = READ_ONLY_DIGEST;
  constructor(
    message = "Read-only while viewing as customer. Exit the customer view to make changes.",
  ) {
    super(message);
  }
}

/** Throws when the context is an active (read-only) impersonation. */
export function assertWritableContext(ctx: Pick<CurrentUserContext, "impersonation">): void {
  if (ctx.impersonation) throw new ImpersonationReadOnlyError();
}
