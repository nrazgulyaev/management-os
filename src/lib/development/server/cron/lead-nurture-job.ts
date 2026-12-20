import "server-only";

import { runJobPerOrganization } from "@/features/jobs/per-org";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { runLeadNurtureForOrg } from "../sales/nurture-engine";

/**
 * dev_os_lead_nurture (every 10 min): per org — WhatsApp STOP opt-outs,
 * stop finished sequences (reply / opt-out / lead closed), send due steps
 * inside 09:00–19:00 Bali, speed-to-lead SLA alerts.
 */
export async function runDevOsLeadNurture(handle: JobRunHandle): Promise<JobOutcome> {
  return runJobPerOrganization(handle, runDevOsLeadNurtureForOrg);
}

async function runDevOsLeadNurtureForOrg(handle: JobRunHandle, organizationId: string): Promise<JobOutcome> {
  const m = await runLeadNurtureForOrg(organizationId);
  if (m.sent || m.failed || m.slaAlerts || m.optOuts || m.stopped) {
    await handle.event("info", "lead nurture run", { organizationId, ...m });
  }
  return {
    status: m.failed > 0 && m.sent === 0 ? "partial_success" : "success",
    summary: `sent ${m.sent}, test-mode ${m.dryRun}, not sent ${m.skipped}, failed ${m.failed}, stopped ${m.stopped}, opt-outs ${m.optOuts}, SLA alerts ${m.slaAlerts}`,
    metrics: { ...m },
  };
}
