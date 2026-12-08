import "server-only";

import { cache } from "react";
import { cookies } from "next/headers";
import { and, eq, lt } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { platformImpersonationSessions } from "@/lib/db/schema/platform-impersonation";
import { getBaseUserContext } from "@/features/auth/base-context";
import { isImpersonationEnabled, securityEncryptionSecret } from "@/lib/env";
import { IMPERSONATION_COOKIE } from "./token-pure";
import {
  resolveImpersonation,
  type ActiveImpersonation,
  type ImpersonationSessionRow,
} from "./resolve-pure";

/** last_seen_at is refreshed at most this often (per-session, not per-request). */
const LAST_SEEN_THROTTLE_MS = 60_000;

async function loadSession(sessionId: string): Promise<ImpersonationSessionRow | null> {
  const db = getDb();
  if (!db) return null;
  try {
    // Keyed by the session PK from a signature-verified token; the resolver
    // then cross-checks adminUserId + organizationId against the token and
    // the live user, so this read cannot cross a tenant boundary.
    const [row] = await db
      .select({
        id: platformImpersonationSessions.id,
        adminUserId: platformImpersonationSessions.adminUserId,
        organizationId: platformImpersonationSessions.organizationId,
        endedAt: platformImpersonationSessions.endedAt,
        expiresAt: platformImpersonationSessions.expiresAt,
      })
      .from(platformImpersonationSessions)
      .where(eq(platformImpersonationSessions.id, sessionId))
      .limit(1);
    return row ?? null;
  } catch {
    // Table missing (migration 0197 not applied) / DB blip → fail closed.
    return null;
  }
}

async function touchSession(active: ActiveImpersonation): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    const stale = new Date(Date.now() - LAST_SEEN_THROTTLE_MS);
    await db
      .update(platformImpersonationSessions)
      .set({ lastSeenAt: new Date() })
      .where(
        and(
          eq(platformImpersonationSessions.id, active.sessionId),
          eq(platformImpersonationSessions.organizationId, active.organizationId),
          lt(platformImpersonationSessions.lastSeenAt, stale),
        ),
      );
  } catch {
    // Best effort — never break a read because the audit touch failed.
  }
}

/**
 * The active impersonation for THIS request, or null. React-cached per
 * request. Zero cost (no cookie read) while PLATFORM_IMPERSONATION_ENABLED is
 * off. Outside a request scope (cron, scripts) `cookies()` throws → null.
 */
export const getActiveImpersonation = cache(
  async function getActiveImpersonation(): Promise<ActiveImpersonation | null> {
    if (!isImpersonationEnabled()) return null;
    const secret = securityEncryptionSecret();
    if (!secret) return null;

    let token: string | undefined;
    try {
      token = (await cookies()).get(IMPERSONATION_COOKIE)?.value;
    } catch {
      return null;
    }
    if (!token) return null;

    const base = await getBaseUserContext();
    const active = await resolveImpersonation({
      enabled: true,
      secret,
      token,
      base,
      adminEmailsRaw: process.env.PLATFORM_ADMIN_EMAILS,
      supportEmailsRaw: process.env.PLATFORM_SUPPORT_EMAILS,
      loadSession,
    });
    if (active) await touchSession(active);
    return active;
  },
);
