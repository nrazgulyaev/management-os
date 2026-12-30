/**
 * Keeps the daily pages loaded on the server; see
 * `src/features/jobs/warm-routes-job.ts`. Auth: the shared `CRON_SECRET` check.
 */

import { type NextRequest } from "next/server";
import { handleCronJobRequest } from "@/features/jobs/cron-handler";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: NextRequest) {
  return handleCronJobRequest(request, "warm_routes");
}

export async function POST(request: NextRequest) {
  return handleCronJobRequest(request, "warm_routes");
}
