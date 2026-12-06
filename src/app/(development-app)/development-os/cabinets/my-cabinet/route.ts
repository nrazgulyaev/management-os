import { NextResponse, type NextRequest } from "next/server";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { resolveLandingPageForUserId } from "@/lib/development/server/roles/landing-resolver";

export const dynamic = "force-dynamic";

/**
 * /development-os/cabinets/my-cabinet — sends the user to their role's
 * cabinet (resolveLandingPageForUserId).
 *
 * A route handler, not a page: a redirect-only page rendered inside the
 * development-os loading.tsx boundary and, on a hard navigation, the client
 * router threw React error #310 while applying the streamed redirect
 * (Stage 10.7 audit 03-dev-os C4). A handler answers with a plain 307.
 */
export async function GET(request: NextRequest) {
  const me = await getCurrentAppUser();
  const target = me
    ? await resolveLandingPageForUserId(me.id)
    : "/development-os/dashboard";
  return NextResponse.redirect(new URL(target, request.url), 307);
}
