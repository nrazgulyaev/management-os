import "server-only";

import { sendWeeklyForOrg } from "@/features/owner-weekly/send";
import { runJobPerOrganization } from "./per-org";
import type { JobOutcome, JobRunHandle } from "./runner";

/** Monday morning in Bali: last week, for the companies that switched it on. */
export async function runOwnerWeeklySummariesJob(handle: JobRunHandle): Promise<JobOutcome> {
  return runJobPerOrganization(handle, async (_h, organizationId) => {
    const t = await sendWeeklyForOrg(organizationId);
    return {
      status: t.failed ? "partial_success" : "success",
      summary: `Weekly summaries: ${t.owners} owner(s), ${t.sent} message(s) sent, ${t.failed} failed.`,
      metrics: { ...t },
    };
  });
}
