import { NextResponse, type NextRequest } from "next/server";
import { verifyCronAuthFromRequest } from "@/features/jobs/auth";
import { handleCronJobRequest } from "@/features/jobs/cron-handler";
import { hasCalendarFeedDue } from "@/features/jobs/calendar-sync-job";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/** Runs every 5 minutes, so it leaves no trace while no calendar link is waiting. */
export async function GET(request: NextRequest) {
  if (verifyCronAuthFromRequest(request).ok && !(await hasCalendarFeedDue())) {
    return NextResponse.json({ ok: true, summary: "No calendar link is due." });
  }
  return handleCronJobRequest(request, "calendar_sync_active_feeds");
}

export const POST = GET;
