/**
 * Channel-manager + tax-report jobs run without a signed-in user.
 *
 *  - Channel sync/pull/webhook resolved OTA credentials through a "use
 *    server" helper that required a session → in cron/webhook context it
 *    threw, the error was swallowed and the DryRun provider was used:
 *    availability/rates "synced" to nothing, reservations never pulled,
 *    every real OTA webhook failed signature verification. The helper was
 *    also an RPC returning plaintext OTA secrets.
 *  - The channel service module itself was "use server" (unauthenticated
 *    orchestration exports were potential RPCs).
 *  - The monthly tax-report cron called the session-bound server action and
 *    tax-report identity ignored the org (0190).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SCHEDULES, SCHEDULE_EXCLUDED } from "../src/features/jobs/schedules";

const read = (p: string) => readFileSync(p, "utf8");

test("channel credentials: server-only, scoped to the connection's org, used by cron + webhook paths", () => {
  const creds = read("src/lib/channel-manager/credentials.ts");
  assert.match(creds, /^import "server-only";/);
  assert.match(creds, /eq\(channelConnections\.organizationId, organizationId\)/);
  assert.doesNotMatch(creds, /await (requireInternalUser|requireOrgId)\(/);

  const svc = read("src/lib/channel-manager/service.ts");
  assert.equal(
    (svc.match(/openConnectionCredentials\(connection\.id, connection\.organizationId\)/g) ?? []).length,
    4,
  );
  assert.doesNotMatch(svc, /decryptConnectionCredentials/);
  // An undecryptable credential is a sync error, not a silent DryRun.
  assert.equal((svc.match(/credentials could not be decrypted/g) ?? []).length, 3);
});

test("channel service is not an RPC surface; conflict actions require an internal user", () => {
  const svc = read("src/lib/channel-manager/service.ts");
  assert.match(svc, /^import "server-only";/);
  assert.doesNotMatch(svc, /^"use server";/m);
  const ui = read("src/components/development/channels/conflict-resolution-actions.tsx");
  assert.match(ui, /from "@\/lib\/channel-manager\/conflict-actions"/);
  const actions = read("src/lib/channel-manager/conflict-actions.ts");
  assert.match(actions, /^"use server";/);
  assert.equal((actions.match(/await requireInternalUser\(\);/g) ?? []).length, 2);
  const legacy = read("src/lib/channel-manager/actions.ts");
  assert.doesNotMatch(legacy, /export async function decryptConnectionCredentials/);
  assert.match(legacy, /getRedactedCredentials[\s\S]{0,200}await requireInternalUser\(\);/);
});

test("tax report: generator is server-only + org-explicit; action wraps it; cron runs per org", () => {
  const gen = read("src/lib/development/server/tax/tax-report-generator.ts");
  assert.match(gen, /^import "server-only";/);
  assert.match(gen, /export async function generateTaxPeriodReportForOrg\(\s*input:[^,]+,\s*organizationId: string,/);
  assert.doesNotMatch(gen, /await (requireInternalUser|requireOrgId)\(/);
  assert.match(gen, /eq\(taxPeriodReports\.organizationId, organizationId\),\s*eq\(taxPeriodReports\.taxTypeId, parsed\.taxTypeId\)/);
  assert.doesNotMatch(gen, /Report belongs to another organization/);

  const actions = read("src/lib/development/server/tax/tax-actions.ts");
  assert.match(actions, /export async function generateTaxPeriodReport\([\s\S]{0,300}await requireInternalUser\(\);[\s\S]{0,200}requireOrgId\(\);[\s\S]{0,100}generateTaxPeriodReportForOrg\(input, organizationId\)/);

  const job = read("src/lib/development/server/cron/tax-period-report-job.ts");
  assert.match(job, /for \(const organizationId of await listJobOrganizationIds\(\)\)/);
  assert.match(job, /visibleToOrg\(taxTypes\.organizationId, organizationId\)/);
  assert.match(job, /generateTaxPeriodReportForOrg\(/);
});

test("0190: tax report identity includes the organization", () => {
  const mig = read("drizzle/0190_tax_period_reports_unique_per_org.sql");
  assert.match(mig, /DROP INDEX IF EXISTS tax_period_reports_type_period_direction_unique/);
  assert.match(mig, /ON tax_period_reports \(organization_id, tax_type_id, period_start, period_end,/);
  const schema = read("src/lib/db/schema/tax.ts");
  assert.match(schema, /uniqueIndex\("tax_period_reports_org_type_period_direction_unique"\)\.on\(\s*t\.organizationId,/);
});

test("schedule: channel sync/pull and the tax report are now scheduled", () => {
  for (const name of ["channel-inventory-sync", "channel-rates-sync", "channel-reservations-pull", "dev-os-tax-period-report"]) {
    assert.ok(SCHEDULES[name], name);
    assert.equal(SCHEDULE_EXCLUDED[name], undefined);
  }
  assert.equal(SCHEDULES["dev-os-tax-period-report"]!.cron, "0 9 1 * *");
  assert.deepEqual(Object.keys(SCHEDULE_EXCLUDED).sort(), ["health", "run-all"]);
});
