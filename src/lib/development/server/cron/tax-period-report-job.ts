import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { taxTypes } from "@/lib/db/schema/tax";
import { generateTaxPeriodReportForOrg } from "@/lib/development/server/tax/tax-report-generator";
import { visibleToOrg } from "@/lib/development/server/reference-scope";
import { listJobOrganizationIds } from "@/features/jobs/per-org";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { errorText } from "@/lib/errors/user-error-pure";

/**
 * Stage 4.A.2 — Monthly tax period report generation.
 *
 * For each active tax type with reporting_period='monthly', generates
 * (or refreshes) a draft report aggregating the prior calendar month.
 * Operator finalises manually. Schedule: monthly on the 1st @ 02:00.
 */
export async function runDevOsTaxPeriodReport(
  handle: JobRunHandle,
): Promise<JobOutcome> {
  const db = getDb();
  if (!db) {
    return {
      status: "failed",
      summary: "Database is not configured.",
      metrics: { generated: 0 },
      error: "DB unavailable",
    };
  }
  // Prior calendar month (UTC dates — the job runs on the 1st).
  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  const startStr = periodStart.toISOString().slice(0, 10);
  const endStr = periodEnd.toISOString().slice(0, 10);

  // Per organization (PLAT-1 follow-up): the job used to call the
  // signed-in-user server action, which threw for every tax type, and would
  // have aggregated one org only. Each org gets its own declarations for
  // its own + the platform-wide tax types.
  let generated = 0;
  let failed = 0;
  let totalTypes = 0;
  for (const organizationId of await listJobOrganizationIds()) {
    const types = await db
      .select({ id: taxTypes.id, key: taxTypes.typeKey })
      .from(taxTypes)
      .where(and(eq(taxTypes.isActive, true), visibleToOrg(taxTypes.organizationId, organizationId)));
    totalTypes += types.length;
    for (const t of types) {
      try {
        const out = await generateTaxPeriodReportForOrg(
          { taxTypeId: t.id, periodStart: startStr, periodEnd: endStr },
          organizationId,
        );
        generated += 1;
        await handle.event("info", "tax_period_report_generated", {
          organizationId,
          taxTypeKey: t.key,
          period: `${startStr} → ${endStr}`,
          transactionCount: out.transactionCount,
        });
      } catch (err) {
        failed += 1;
        await handle.event("error", "tax_period_report_failed", {
          organizationId,
          taxTypeKey: t.key,
          error: errorText(err),
        });
      }
    }
  }
  return {
    status: failed === 0 ? "success" : generated > 0 ? "partial_success" : "failed",
    summary: `Tax period reports: ${generated} generated, ${failed} failed for ${startStr} → ${endStr}.`,
    metrics: { generated, failed, total_types: totalTypes },
  };
}
