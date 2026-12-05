/**
 * PROD-8 — critical path never computed in production (only caller was an
 *          unscheduled cron that also failed on requireInternalUser; the page
 *          promised a manual recompute that did not exist).
 * INT-1  — payment + bank-feed webhooks always returned 401 (provider built
 *          with no credentials) and never stored or audited anything.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const SERVICE = "src/lib/development/server/schedule/critical-path-service.ts";
const ACTIONS = "src/lib/development/server/schedule/schedule-actions.ts";
const JOB = "src/lib/development/server/cron/critical-path-recompute-job.ts";
const PAY = "src/lib/payment-processors/webhook-handler.ts";
const BANK = "src/lib/banking/webhook-handler.ts";

test("PROD-8: recompute lives in a non-RPC module, project + tasks scoped to the org", () => {
  const s = read(SERVICE);
  assert.doesNotMatch(s, /^"use server"/m);
  assert.match(s, /eq\(projects\.id, projectId\), eq\(projects\.organizationId, organizationId\)/);
  assert.match(s, /eq\(workPackages\.projectId, projectId\),\s*eq\(projectTasks\.organizationId, organizationId\)/);
  assert.match(s, /inArray\(taskDependencies\.successorId, taskIds\)/);
});

test("PROD-8: button action + automatic recompute after task / dependency edits", () => {
  const s = read(ACTIONS);
  assert.match(s, /export async function recomputeProjectCriticalPathAction\(/);
  assert.ok((s.match(/recomputeCriticalPathAfterEdit\(/g) ?? []).length >= 3);
  assert.match(s, /eq\(workPackages\.id, parsed\.workPackageId\),\s*eq\(workPackages\.organizationId, organizationId\)/);
  const page = read("src/app/(development-app)/development-os/projects/[slug]/schedule/page.tsx");
  assert.match(page, /<RecomputeCriticalPathButton projectId=\{project\.realProjectId\} \/>/);
  assert.doesNotMatch(page, /Manual recompute via the schedule\s+actions/);
});

test("PROD-8: the cron passes each project's org and no longer needs a session", () => {
  const s = read(JOB);
  assert.match(s, /p\.organization_id::text AS organization_id/);
  assert.match(s, /recomputeCriticalPathForProject\(\{\s*projectId: row\.project_id,\s*organizationId: row\.organization_id,/);
  assert.doesNotMatch(s, /schedule-actions/);
  assert.match(s, /listJobOrganizationIds\(\)/);
});

test("INT-1 payments: verified with each org connection's own secret, never DryRun-by-construction", () => {
  const s = read(PAY);
  assert.doesNotMatch(s, /selectPaymentProvider\(config\.provider, null\)/);
  assert.match(s, /openCredentials<PaymentCredentials>\(c\.credentials\)/);
  assert.match(s, /ne\(paymentProcessorConnections\.status, "archived"\)/);
  assert.match(s, /action: "payments\.webhook\.rejected"/);
});

test("INT-1 payments: verified events are stored per org, idempotently, and audited", () => {
  const s = read(PAY);
  assert.match(s, /insert\(paymentWebhookEvents\)[\s\S]{0,200}organizationId: verified\.organizationId/);
  assert.match(s, /\.onConflictDoNothing\(\)/);
  assert.match(s, /eq\(paymentIntents\.processorConnectionId, verified\.connectionId\),\s*eq\(paymentIntents\.organizationId, verified\.organizationId\)/);
  assert.doesNotMatch(s, /settleContractMilestonePaid/); // money settles only via the Xendit path
});

test("INT-1 banking: per-org secret (Revolut with replay window) → org-scoped sync", () => {
  const s = read(BANK);
  assert.doesNotMatch(s, /selectBankProvider\(config\.provider, null\)/);
  assert.match(s, /verifyRevolutWebhook\(\{ rawBody, timestamp, signature, secret \}\)/);
  assert.match(s, /syncTransactionsForConnection\(match\.id, match\.organizationId\)/);
  assert.match(s, /action: "banking\.webhook\.rejected"/);
});

test("INT-1: routes no longer pass a global env secret; providers page copy is honest", () => {
  for (const f of [
    "src/app/api/webhooks/payments/stripe/route.ts",
    "src/app/api/webhooks/payments/wise/route.ts",
    "src/app/api/webhooks/banking/revolut/route.ts",
    "src/app/api/webhooks/banking/wise/route.ts",
  ]) {
    assert.doesNotMatch(read(f), /secretFromEnv/, f);
  }
  assert.doesNotMatch(read("src/app/(dashboard)/dashboard/payments/providers/page.tsx"), /wired live today/);
});
