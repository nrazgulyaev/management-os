import { NextResponse, type NextRequest } from "next/server";
import { verifyCronAuthFromRequest } from "@/features/jobs/auth";
import { handleCronJobRequest } from "@/features/jobs/cron-handler";
import { hasDeliveryAccounts } from "@/lib/channel-manager/delivery/worker";
import { hasScheduled } from "@/lib/messaging/outgoing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/** Runs every minute, so it leaves no trace while no company sells through channels and no message waits. */
export async function GET(request: NextRequest) {
  if (verifyCronAuthFromRequest(request).ok && !(await hasDeliveryAccounts()) && !(await hasScheduled())) {
    return NextResponse.json({ ok: true, summary: "No company sells through channels yet." });
  }
  return handleCronJobRequest(request, "channel_delivery");
}

export const POST = GET;
