/**
 * Every export of a "use server" module is a public RPC (Next registers it in
 * the server-action manifest, callable by POST with its action id). Internal
 * helpers — cron/batch runners, functions that trust a caller-supplied
 * organizationId / ownerId — must live in server-only modules instead.
 *
 * Guards the 2026-12 sweep: the named helpers below must never be exported
 * from a "use server" file again, and no "use server" export may take an
 * organization id as its first positional argument without verifying it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const useServerFiles = walk("src").filter((f) =>
  /^\s*["']use server["']/.test(readFileSync(f, "utf8")),
);

const FORBIDDEN_RPC_EXPORTS = [
  "executeJob",
  "executeAllJobs",
  "processExportRequest",
  "processPendingExportRequests",
  "deleteExpiredExports",
  "getAgentEligibility",
  "getAgentRuntimeConfig",
  "appendSystemStatusReply",
  "generateTaskFromPlan",
  "cancelInvestorPortalRequest",
  "createReviewRequestForBooking",
  "createReviewRequestsForRecentCheckouts",
  "listActiveConnectionsForCron",
  "ingestTouchpoint",
  "recordConversion",
  "runAttributionForOrg",
  "syncCampaignsForConnection",
  "syncMetricsForConnection",
  "getMarketingDashboardMetrics",
  "aggregateUsageForAllOrgs",
  "rollupWeeklyForOrg",
  "recordUsageMetrics",
  "pruneOldApiLogs",
  "pruneOldRateLimitBuckets",
  "grantUserRole",
  "revokeUserRole",
  "checkAndIncrementRateLimit",
  "_setEmailProviderForTest",
];

test("internal helpers are not exported from any \"use server\" module", () => {
  const offenders: string[] = [];
  for (const f of useServerFiles) {
    const src = readFileSync(f, "utf8");
    for (const name of FORBIDDEN_RPC_EXPORTS) {
      const fn = new RegExp(`export\\s+(?:async\\s+)?function\\s+${name}\\b`);
      const re = new RegExp(`export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`);
      if (fn.test(src) || re.test(src)) offenders.push(`${f}: ${name}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("no \"use server\" export takes an org id it does not verify", () => {
  const offenders: string[] = [];
  const sig = /export\s+async\s+function\s+(\w+)\s*\(\s*(organizationId|orgId)\s*[:?]/g;
  for (const f of useServerFiles) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(sig)) {
      // Allowed only when the body compares the argument to the caller's
      // own org (requireOrgId) — or, for the company switcher, to the
      // caller's own memberships (getMyMemberships) — before use.
      const body = src.slice(m.index!, m.index! + 600);
      if (!/requireOrgId\(\)|getMyMemberships\(\)/.test(body)) offenders.push(`${f}: ${m[1]}`);
    }
  }
  assert.deepEqual(offenders, []);
});
