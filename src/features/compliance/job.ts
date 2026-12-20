import "server-only";

import { runJobPerOrganization } from "@/features/jobs/per-org";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { runComplianceAlertsForOrg } from "./server";

/** compliance_expiry_alerts (daily 08:00 Bali): per org, one in-app alert per item per threshold. */
export async function runComplianceExpiryAlertsJob(handle: JobRunHandle): Promise<JobOutcome> {
  return runJobPerOrganization(handle, async (h, organizationId) => {
    const m = await runComplianceAlertsForOrg(organizationId);
    if (m.queued) await h.event("info", "compliance alerts queued", { organizationId, ...m });
    return { status: "success", summary: `${m.queued} alert(s) queued, ${m.alreadySent} already sent`, metrics: { ...m } };
  });
}
