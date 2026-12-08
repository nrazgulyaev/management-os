import "server-only";

import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { platformImpersonationSessions } from "@/lib/db/schema/platform-impersonation";
import {
  IMPERSONATION_MAX_TTL_SECONDS,
  signImpersonationToken,
  type ImpersonationTokenPayload,
} from "./token-pure";
import type { PlatformTier } from "@/features/auth/require-super-admin-pure";

export const IMPERSONATION_TTL_SECONDS = IMPERSONATION_MAX_TTL_SECONDS;

export interface StartedSession {
  sessionId: string;
  token: string;
  expiresAt: Date;
}

/**
 * Create the server-side session row and the signed cookie value. The caller
 * has ALREADY authenticated the operator (requirePlatformViewer) and checked
 * the feature flag; this only persists + signs.
 */
export async function createImpersonationSession(input: {
  adminUserId: string;
  operatorEmail: string;
  organizationId: string;
  organizationCode: string;
  tier: PlatformTier;
  secret: string;
}): Promise<StartedSession> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  const now = Date.now();
  const expiresAt = new Date(now + IMPERSONATION_TTL_SECONDS * 1000);
  const [row] = await db
    .insert(platformImpersonationSessions)
    .values({
      adminUserId: input.adminUserId,
      organizationId: input.organizationId,
      tier: input.tier,
      expiresAt,
    })
    .returning({ id: platformImpersonationSessions.id });
  const payload: ImpersonationTokenPayload = {
    v: 1,
    sid: row.id,
    aid: input.adminUserId,
    oid: input.organizationId,
    oc: input.organizationCode,
    em: input.operatorEmail,
    iat: Math.floor(now / 1000),
    exp: Math.floor(expiresAt.getTime() / 1000),
  };
  const token = await signImpersonationToken(payload, input.secret);
  return { sessionId: row.id, token, expiresAt };
}

/** Mark the session ended (idempotent). Returns the row's start time if it was live. */
export async function endImpersonationSession(input: {
  sessionId: string;
  adminUserId: string;
  organizationId: string;
  reason: string;
}): Promise<{ startedAt: Date } | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .update(platformImpersonationSessions)
    .set({ endedAt: new Date(), endedReason: input.reason })
    .where(
      and(
        eq(platformImpersonationSessions.id, input.sessionId),
        eq(platformImpersonationSessions.adminUserId, input.adminUserId),
        eq(platformImpersonationSessions.organizationId, input.organizationId),
        isNull(platformImpersonationSessions.endedAt),
      ),
    )
    .returning({ startedAt: platformImpersonationSessions.startedAt });
  return row ?? null;
}
