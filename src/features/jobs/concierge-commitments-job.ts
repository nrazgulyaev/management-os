import "server-only";

import { listJobOrganizationIds } from "./per-org";
import { scanOrgCommitments } from "@/features/concierge/commitments-service";
import type { JobOutcome, JobRunHandle } from "./runner";

/** Wave 8 — hourly: extract staff promises from new outbound guest messages (AI when configured, else heuristic). */
export async function runConciergeCommitmentsJob(_handle: JobRunHandle): Promise<JobOutcome> {
  const orgIds = await listJobOrganizationIds();
  let scanned = 0, created = 0, ai = 0, failed = 0;
  for (const org of orgIds) {
    try {
      const r = await scanOrgCommitments(org);
      scanned += r.scanned; created += r.created; ai += r.aiMessages;
    } catch (err) {
      failed++;
      console.error(`[concierge-commitments] org ${org} failed:`, err);
    }
  }
  return {
    status: failed > 0 && failed === orgIds.length && orgIds.length > 0 ? "failed" : "success",
    summary: `Scanned ${scanned} staff message(s), ${created} commitment(s) created (${ai} via AI), ${failed} org(s) failed.`,
    metrics: { orgs: orgIds.length, scanned, created, ai, failed },
  };
}
