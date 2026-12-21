import { NextRequest, NextResponse } from "next/server";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { readRequestCtx } from "@/lib/esign/request-ctx";
import { serveDocument } from "@/lib/development/server/data-room/data-room-access";

/**
 * GET /api/investor-portal/data-room/[roomId]/documents/[docId]?action=open|download
 * Investor id comes from the portal session. Grant, expiry, NDA and room
 * membership are re-checked on every request; the 302 target is a ~60 s signed URL.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ roomId: string; docId: string }> }) {
  const { roomId, docId } = await params;
  const session = await getInvestorSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const action = req.nextUrl.searchParams.get("action") === "download" ? "download" : "open";
  const res = await serveDocument({ kind: "investor", investorId: session.investorId, roomId }, docId, action, await readRequestCtx());
  if (!res.ok) {
    const status = res.code === "nda_required" ? 403 : res.code === "not_found" ? 404 : res.code === "unavailable" ? 503 : 403;
    return NextResponse.json({ error: res.error }, { status, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.redirect(res.url, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
