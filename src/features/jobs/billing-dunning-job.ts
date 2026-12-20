import "server-only";

import { listJobOrganizationIds } from "./per-org";
import { runDunning } from "@/features/billing/dunning";
import type { JobOutcome, JobRunHandle } from "./runner";

/** Wave 7 — daily SaaS-subscription dunning (reminders day 0/3/7, suspend day 10). */
export async function runBillingDunningJob(_handle: JobRunHandle): Promise<JobOutcome> {
  const orgIds = await listJobOrganizationIds();
  const m = await runDunning(orgIds);
  return {
    status: "success",
    summary: `Dunning: ${m.reminders} reminder stage(s), ${m.suspended} suspended, ${m.skippedComp} comp skipped (emails: ${m.emailsSent} sent / ${m.emailsDryRun} dry-run / ${m.emailsFailed} failed).`,
    metrics: { ...m },
  };
}
