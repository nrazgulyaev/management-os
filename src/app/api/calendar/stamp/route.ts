import { NextResponse } from "next/server";
import { AuthorizationError, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { calendarStamp } from "@/features/calendar/stamp";
import { logger } from "@/lib/observability/logger";

export const dynamic = "force-dynamic";

/** Has the calendar changed? Asked every few seconds by an open calendar. */
export async function GET() {
  try {
    await requirePermission("bookings.read");
    return NextResponse.json({ stamp: await calendarStamp(await requireOrgId()) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    if (err instanceof AuthorizationError) return NextResponse.json({ error: "No access." }, { status: 403 });
    logger.error("calendar stamp not read", { area: "calendar.stamp", error: err instanceof Error ? err.message : "unknown" });
    return NextResponse.json({ error: "Try again." }, { status: 500 });
  }
}
