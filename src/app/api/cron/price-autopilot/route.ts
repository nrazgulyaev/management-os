import { NextResponse, type NextRequest } from "next/server";
import { verifyCronAuthFromRequest } from "@/features/jobs/auth";
import { handleCronJobRequest } from "@/features/jobs/cron-handler";
import { autopilotOrganizations } from "@/features/price-autopilot/run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/** Leaves no trace while no company has price scenarios switched on. */
export async function GET(request: NextRequest) {
  if (verifyCronAuthFromRequest(request).ok && (await autopilotOrganizations()).size === 0) {
    return NextResponse.json({ ok: true, summary: "Price scenarios are off everywhere." });
  }
  return handleCronJobRequest(request, "price_autopilot");
}

export const POST = GET;
