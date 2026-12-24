import { NextResponse, type NextRequest } from "next/server";
import { tripPulse } from "@/features/booking-site/trips";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** An open trip page asks here if a friend changed something, and reloads only then. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const at = await tripPulse((await params).token);
  return NextResponse.json({ at }, { status: at ? 200 : 404, headers: { "Cache-Control": "no-store" } });
}
