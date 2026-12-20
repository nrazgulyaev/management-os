import { NextResponse, type NextRequest } from "next/server";
import { unsubscribeByToken } from "@/lib/development/server/sales/nurture-unsubscribe";

/**
 * Unsubscribe endpoint for lead nurture emails.
 *  · POST from mail clients (RFC 8058 one-click, body "List-Unsubscribe=One-Click") → 200.
 *  · POST from the /unsubscribe/<token> page form → 303 back to the page.
 * GET never changes anything (link scanners prefetch GETs) — it just
 * redirects to the confirmation page.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("t") ?? "";
  const body = await request.text().catch(() => "");
  const oneClick = body.includes("List-Unsubscribe=One-Click");
  const ok = await unsubscribeByToken(token);
  if (oneClick) return new NextResponse(ok ? "Unsubscribed" : "Unknown link", { status: ok ? 200 : 404 });
  const url = new URL(`/unsubscribe/${encodeURIComponent(token)}`, request.nextUrl.origin);
  if (ok) url.searchParams.set("done", "1");
  return NextResponse.redirect(url, 303);
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("t") ?? "";
  return NextResponse.redirect(new URL(`/unsubscribe/${encodeURIComponent(token)}`, request.nextUrl.origin), 303);
}
