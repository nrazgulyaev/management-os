import "server-only";

import { asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { organizations } from "@/lib/db/schema/saas";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { getScopedOrgId, runWithOrgContext } from "@/features/auth/org-context";
import type { JobOutcome, JobRunHandle, RunStatus } from "./runner";

/**
 * SEC-3b — which organizations a job run works for.
 *
 *   · inside an explicit scope (runWithOrgContext)  → that org only
 *   · "Run now" by a signed-in user                 → the caller's org only
 *   · cron (no session)                             → every active org
 *
 * Before SEC-3b a session-less job resolved requireOrgId() to the internal
 * ARCONIQUE_DEFAULT org, so other tenants were never processed and the
 * internal org received everything.
 */
export async function listJobOrganizationIds(): Promise<string[]> {
  const scoped = getScopedOrgId();
  if (scoped) return [scoped];

  const ctx = await getCurrentUserContext().catch(() => null);
  const sessionOrg = ctx?.appUser?.organizationId ?? null;
  if (sessionOrg) return [sessionOrg];

  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.isActive, true))
    .orderBy(asc(organizations.createdAt));
  return rows.map((r) => r.id);
}

/** Run `fn` once per job organization, each inside that org's scope. */
export async function forEachJobOrganization<T>(
  fn: (organizationId: string) => Promise<T>,
): Promise<Array<{ organizationId: string; result?: T; error?: string }>> {
  const out: Array<{ organizationId: string; result?: T; error?: string }> = [];
  for (const organizationId of await listJobOrganizationIds()) {
    try {
      const result = await runWithOrgContext(organizationId, () => fn(organizationId));
      out.push({ organizationId, result });
    } catch (err) {
      out.push({
        organizationId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return out;
}

/**
 * Turn a job written for ONE org into a job over every job organization.
 * Numeric metrics are summed; status is success / partial_success / failed
 * depending on how many orgs failed.
 */
export async function runJobPerOrganization(
  handle: JobRunHandle,
  perOrg: (handle: JobRunHandle, organizationId: string) => Promise<JobOutcome>,
): Promise<JobOutcome> {
  const results = await forEachJobOrganization((orgId) => perOrg(handle, orgId));
  if (results.length === 0) {
    return {
      status: "success",
      summary: "No active organizations.",
      metrics: { organizations: 0 },
    };
  }

  const metrics: Record<string, unknown> = { organizations: results.length };
  const summaries: string[] = [];
  let failed = 0;
  for (const r of results) {
    const outcome = r.result;
    if (!outcome || outcome.status === "failed") failed += 1;
    if (r.error) {
      await handle.event("error", "Job failed for organization", {
        organizationId: r.organizationId,
        error: r.error,
      });
    }
    if (outcome) {
      for (const [k, v] of Object.entries(outcome.metrics)) {
        if (typeof v === "number") metrics[k] = ((metrics[k] as number) ?? 0) + v;
      }
      if (results.length === 1) summaries.push(outcome.summary);
    }
  }
  metrics.organizationsFailed = failed;

  const status: RunStatus =
    failed === 0 ? "success" : failed === results.length ? "failed" : "partial_success";
  const summary =
    results.length === 1
      ? summaries[0] ?? results[0].error ?? "Failed."
      : `${results.length - failed}/${results.length} organization(s) processed${failed ? `, ${failed} failed` : ""}.`;
  const firstError = results.find((r) => r.error)?.error;
  return { status, summary, metrics, ...(status === "failed" && firstError ? { error: firstError } : {}) };
}
