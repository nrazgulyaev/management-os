/**
 * SEC-3b (Stage 10.7 audit, SEC-1/SEC-3 tail) — requireOrgId() no longer
 * falls back to the ARCONIQUE_DEFAULT org when there is no session.
 * Session-less work (cron, webhooks) states its org via runWithOrgContext().
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getScopedOrgId, runWithOrgContext } from "../src/features/auth/org-context";

const read = (p: string) => readFileSync(p, "utf8");

test("runWithOrgContext scopes every await inside it, nests, and leaks nothing out", async () => {
  assert.equal(getScopedOrgId(), null);
  const seen: Array<string | null> = [];
  await runWithOrgContext("org-a", async () => {
    await new Promise((r) => setTimeout(r, 1));
    seen.push(getScopedOrgId());
    await runWithOrgContext("org-b", async () => {
      seen.push(getScopedOrgId());
    });
    seen.push(getScopedOrgId());
  });
  seen.push(getScopedOrgId());
  assert.deepEqual(seen, ["org-a", "org-b", "org-a", null]);
});

test("parallel scopes do not bleed into each other", async () => {
  const out = await Promise.all(
    ["x", "y", "z"].map((id) =>
      runWithOrgContext(id, async () => {
        await new Promise((r) => setTimeout(r, Math.random() * 5));
        return getScopedOrgId();
      }),
    ),
  );
  assert.deepEqual(out, ["x", "y", "z"]);
});

test("runWithOrgContext refuses an empty org id", () => {
  assert.throws(() => runWithOrgContext("", async () => 1));
});

test("requireOrgId: explicit scope first, then session, then throw — no internal-org fallback", () => {
  const s = read("src/features/auth/require-org.ts");
  const body = s.slice(s.indexOf("export async function requireOrgId"));
  assert.doesNotMatch(body, /getOrganizationByCode\(/);
  assert.doesNotMatch(body, /legacyOrg/);
  assert.doesNotMatch(s, /^import .*getOrganizationByCode/m);
  const scopedAt = body.indexOf("getScopedOrgId()");
  const sessionAt = body.indexOf("getCurrentUserContext()");
  assert.ok(scopedAt > 0 && sessionAt > scopedAt, "scope must be checked before the session");
  assert.match(body, /throw new Error\(\s*"No organization context/);
});

test("job org selection: scope → caller's org on Run now → every active org from cron", () => {
  const s = read("src/features/jobs/per-org.ts");
  const fn = s.slice(s.indexOf("export async function listJobOrganizationIds"));
  const a = fn.indexOf("getScopedOrgId()");
  const b = fn.indexOf("appUser?.organizationId");
  const c = fn.indexOf("organizations.isActive");
  assert.ok(a > 0 && b > a && c > b);
  assert.match(s, /runWithOrgContext\(organizationId, \(\) => fn\(organizationId\)\)/);
});

test("session-less jobs that reached requireOrgId now run per organization", () => {
  for (const [file, fn] of [
    ["src/features/jobs/ai-operations-summary-job.ts", "runAiOperationsSummaryForOrg"],
    ["src/features/jobs/low-stock-job.ts", "runLowStockScanForOrg"],
    ["src/lib/development/server/cron/executive-digest-monthly-job.ts", "runDevOsExecutiveDigestMonthlyForOrg"],
    ["src/lib/development/server/cron/risk-radar-weekly-job.ts", "runDevOsRiskRadarWeeklyForOrg"],
    ["src/lib/development/server/cron/manager-performance-recompute-job.ts", "runDevOsManagerPerformanceRecomputeForOrg"],
  ] as const) {
    assert.match(read(file), new RegExp(`runJobPerOrganization\\(handle, ${fn}\\)`), file);
  }
  assert.match(read("src/features/jobs/notification-digest-job.ts"), /forEachJobOrganization\(/);
  assert.match(read("src/lib/owner-intel/daily-digest-job.ts"), /forEachJobOrganization\(\(\) => listOwnerIntel\(\)\)/);
});

test("raw SQL in per-org jobs filters by the org being processed", () => {
  assert.match(
    read("src/lib/development/server/cron/risk-radar-weekly-job.ts"),
    /FROM dev_transactions[\s\S]{0,120}AND organization_id = \$\{organizationId\}/,
  );
  assert.match(
    read("src/lib/development/server/cron/manager-performance-recompute-job.ts"),
    /AND organization_id = \$\{organizationId\}/,
  );
});

test("low-stock alerts carry the org and dedupe per org", () => {
  const s = read("src/features/jobs/low-stock-job.ts");
  assert.match(s, /dedupeKey = `\$\{lowStockDedupeKey\(role\)\}:\$\{organizationId\}`/);
  assert.match(s, /queueNotification\(\{\s*organizationId,/);
});

test("monthly statements resolve settings/deductions for the org being generated", () => {
  const s = read("src/app/api/cron/statements-monthly/route.ts");
  const loop = s.slice(s.indexOf("for (const org of orgs) {"));
  assert.match(loop.slice(0, 400), /await runWithOrgContext\(org\.id, async \(\) => \{/);
});
