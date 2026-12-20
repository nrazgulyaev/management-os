import "server-only";

import { runJobPerOrganization } from "@/features/jobs/per-org";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { runSalesDigestForOrg } from "../sales/digest";

/** dev_os_sales_digest (daily 08:00 Bali): per org, one My Day summary per opted-in user. */
export async function runDevOsSalesDigest(handle: JobRunHandle): Promise<JobOutcome> {
  return runJobPerOrganization(handle, async (h, organizationId) => {
    const m = await runSalesDigestForOrg(organizationId);
    if (m.sent || m.failed) await h.event("info", "sales digest run", { organizationId, ...m });
    return {
      status: m.failed > 0 && m.sent === 0 ? "partial_success" : "success",
      summary: `sent ${m.sent}, nothing open ${m.skippedZero}, already sent ${m.alreadySent}, failed ${m.failed}`,
      metrics: { ...m },
    };
  });
}
