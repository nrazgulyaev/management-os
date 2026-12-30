/**
 * Stage 10.7 Phase 4 #6 — EXIT "view as customer".
 *
 * A route handler (not a server action) on purpose: while a session is
 * active the middleware refuses every non-GET request EXCEPT this one path
 * (IMPERSONATION_EXIT_PATH), so the operator can always get out.
 *
 * Idempotent and harmless: it only ever ENDS a session identified by a
 * validly signed token, and always clears the cookie.
 */
import { NextResponse, type NextRequest } from "next/server";
import { recordAuditEvent } from "@/features/audit/services";
import { endImpersonationSession } from "@/features/impersonation/session";
import {
  IMPERSONATION_COOKIE,
  verifyImpersonationToken,
} from "@/features/impersonation/token-pure";
import { securityEncryptionSecret } from "@/lib/env";
import { urlOnPlatform, requestHost } from "@/lib/platform-hosts";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const token = request.cookies.get(IMPERSONATION_COOKIE)?.value;
  const payload = await verifyImpersonationToken(token, securityEncryptionSecret());

  let returnTo = "/platform";
  if (payload) {
    try {
      const ended = await endImpersonationSession({
        sessionId: payload.sid,
        adminUserId: payload.aid,
        organizationId: payload.oid,
        reason: "operator_exit",
      });
      if (ended) {
        await recordAuditEvent({
          actorUserId: payload.aid,
          organizationId: payload.oid,
          action: "platform.impersonate.end",
          entityType: "organization",
          entityId: payload.oid,
          metadata: {
            organizationCode: payload.oc,
            sessionId: payload.sid,
            sessionDurationMs: Date.now() - ended.startedAt.getTime(),
          },
        });
      }
    } catch (err) {
      console.error("[impersonation] end failed", err);
    }
    returnTo = `/platform/${encodeURIComponent(payload.oc)}`;
  }

  const res = NextResponse.redirect(new URL(urlOnPlatform("platform", returnTo, requestHost(request.headers)), request.url), 303);
  res.cookies.set(IMPERSONATION_COOKIE, "", {
    maxAge: 0,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
  return res;
}
