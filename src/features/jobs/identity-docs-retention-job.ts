import "server-only";

import { getDb } from "@/lib/db/client";
import { sealPlaintextDocumentNumbers } from "@/features/checkins/document-number";
import { purgeEndedTrips } from "@/features/booking-site/trips";
import { runIdentityRetentionForOrg } from "@/lib/identity-docs/core";
import { runJobPerOrganization } from "./per-org";
import type { JobOutcome, JobRunHandle } from "./runner";

/**
 * identity_docs_retention (daily): per organization, deletes identity-document
 * files (and marks the rows purged) once the org's retention window has passed
 * - guests: N days after checkout (default 30); buyers/investors only when the
 * org set a window. Also marks documents past their own expiry date as
 * expired. Idempotent. When secure storage is not configured it is a DRY RUN:
 * it only reports what is due and changes nothing. Group trips of the booking
 * site that are past their date go in the same nightly pass, and so does
 * encrypting guest document numbers still stored readable.
 */
export async function runIdentityDocsRetentionJob(handle: JobRunHandle): Promise<JobOutcome> {
  const db = getDb();
  if (!db) {
    return {
      status: "failed",
      summary: "Database is not configured.",
      metrics: { scanned: 0, purged: 0, failed: 0, markedExpired: 0 },
      error: "DB unavailable",
    };
  }
  return runJobPerOrganization(handle, async (h, organizationId) => {
    await purgeEndedTrips(organizationId);
    const r = await runIdentityRetentionForOrg(db, organizationId);
    if (r.dryRun) {
      await h.event("warning", "identity retention is a dry run: secure storage is not configured", {
        organizationId,
        due: r.scanned,
      });
    } else if (r.purged || r.failed) {
      await h.event("info", "identity documents purged", { organizationId, purged: r.purged, failed: r.failed });
    }
    // After the purge, so that a number due for deletion is not encrypted first.
    let sealFailed = false;
    try {
      const sealed = await sealPlaintextDocumentNumbers(db, organizationId);
      if (sealed) await h.event("info", "guest document numbers encrypted", { organizationId, sealed });
    } catch {
      // The database driver's error can quote the row, so it is not logged.
      sealFailed = true;
      await h.event("error", "guest document numbers could not be encrypted: check SECURITY_ENCRYPTION_SECRET and migration 0260", { organizationId });
    }
    const failed = r.failed + (sealFailed ? 1 : 0);
    return {
      status: failed > 0 ? (r.purged > 0 ? "partial_success" : "failed") : "success",
      summary: r.dryRun
        ? `Dry run (storage not configured): ${r.scanned} due, nothing changed`
        : `Purged ${r.purged}/${r.scanned} due · ${r.markedExpired} marked expired · ${r.failed} failed${sealFailed ? " · document numbers not encrypted" : ""}`,
      metrics: { scanned: r.scanned, purged: r.purged, failed, markedExpired: r.markedExpired },
    };
  });
}
