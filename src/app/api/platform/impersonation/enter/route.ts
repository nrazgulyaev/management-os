/**
 * Opens "view as customer" on the customer's platform.
 *
 * The Subscription console starts the session and sends the operator here with
 * the signed token. The operator has a separate session on each platform, so
 * they may have to sign in first. The token is accepted only from the account
 * that started the session; everything else about it is checked again on every
 * request (features/impersonation/active.ts).
 */
import { NextResponse, type NextRequest } from "next/server";
import { getMyMemberships } from "@/features/auth/active-membership";
import { currentPlatformHome } from "@/features/auth/landing";
import {
  IMPERSONATION_COOKIE,
  IMPERSONATION_ENTER_PATH,
  verifyImpersonationToken,
} from "@/features/impersonation/token-pure";
import { isImpersonationEnabled, securityEncryptionSecret } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url), 303);
  const home = await currentPlatformHome();
  const token = request.nextUrl.searchParams.get("t");
  const payload = isImpersonationEnabled()
    ? await verifyImpersonationToken(token, securityEncryptionSecret())
    : null;
  if (!token || !payload) return to(home);

  const mine = await getMyMemberships();
  if (mine.length === 0) {
    const back = `${IMPERSONATION_ENTER_PATH}?t=${encodeURIComponent(token)}`;
    return to(`/login?next=${encodeURIComponent(back)}`);
  }
  if (!mine.some((m) => m.id === payload.aid)) return to(home);

  const res = to(home);
  res.cookies.set(IMPERSONATION_COOKIE, token, {
    maxAge: Math.max(0, payload.exp - Math.floor(Date.now() / 1000)),
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
  return res;
}
