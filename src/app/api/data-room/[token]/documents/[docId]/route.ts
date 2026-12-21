import { NextRequest, NextResponse } from "next/server";
import { readRequestCtx } from "@/lib/esign/request-ctx";
import { serveDocument } from "@/lib/development/server/data-room/data-room-access";

/**
 * GET /api/data-room/[token]/documents/[docId]?action=open|download
 * Token-gated (prospects without a portal login). The token is hashed before
 * lookup; revoke / expiry / NDA are re-checked on every request.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string; docId: string }> }) {
  const { token, docId } = await params;
  const action = req.nextUrl.searchParams.get("action") === "download" ? "download" : "open";
  const res = await serveDocument({ kind: "token", token }, docId, action, await readRequestCtx());
  if (!res.ok) {
    const status = res.code === "not_found" ? 404 : res.code === "unavailable" ? 503 : 403;
    return NextResponse.json({ error: res.error }, { status, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.redirect(res.url, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
