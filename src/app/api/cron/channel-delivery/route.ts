import { NextResponse, type NextRequest } from "next/server";
import { verifyCronAuthFromRequest } from "@/features/jobs/auth";
import { handleCronJobRequest } from "@/features/jobs/cron-handler";
import { hasDeliveryAccounts } from "@/lib/channel-manager/delivery/worker";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/** Runs every minute, so it leaves no trace while no company sells through channels. */
async function run(request: NextRequest) {
  if (verifyCronAuthFromRequest(request).ok && !(await hasDeliveryAccounts())) {
    return NextResponse.json({ ok: true, summary: "No company sells through channels yet." });
  }
  return handleCronJobRequest(request, "channel_delivery");
}

export { run as GET, run as POST };
