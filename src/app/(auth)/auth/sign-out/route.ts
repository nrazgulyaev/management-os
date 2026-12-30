/**
 * Ends the session on this address only; other platforms stay signed in.
 *
 * Stage 5 — plain-POST sign-out (no server action), so it works for
 * read-only demo logins too: middleware lets /auth/* writes through.
 */
import { type NextRequest, NextResponse } from "next/server";
import { getSupabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Owners, investors and buyers return to the sign-in page of their portal. */
function loginPathFor(referer: string | null): string {
  if (!referer || !URL.canParse(referer)) return "/login";
  const { pathname } = new URL(referer);
  const portal = ["/owner", "/investor-portal", "/buyer-portal"].find(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
  return portal ? `/login?next=${encodeURIComponent(portal)}` : "/login";
}

export async function POST(request: NextRequest) {
  const supabase = await getSupabaseServer();
  if (supabase) await supabase.auth.signOut({ scope: "local" });
  return NextResponse.redirect(new URL(loginPathFor(request.headers.get("referer")), request.url), {
    status: 303,
  });
}
