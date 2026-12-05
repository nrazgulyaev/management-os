/**
 * SEC-3c — the executive daily snapshot and the cashflow auto-forecast
 * aggregated source data across ALL orgs and wrote it under ARCONIQUE_DEFAULT.
 * They now run per organization over that org's rows only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const METRICS = "src/lib/development/server/cron/executive-metrics-daily-job.ts";
const CASHFLOW = "src/lib/development/server/cron/cashflow-autogenerate-job.ts";
const ACTIONS = "src/lib/development/server/executive/metrics-actions.ts";

test("both jobs run once per organization", () => {
  assert.match(read(METRICS), /runJobPerOrganization\(handle, runDevOsExecutiveMetricsDailyForOrg\)/);
  assert.match(read(CASHFLOW), /runJobPerOrganization\(handle, runDevOsCashflowAutoGenerateForOrg\)/);
});

test("every source query is filtered to the org being processed", () => {
  const m = read(METRICS);
  for (const table of ["dev_bank_accounts", "projects", "cashflow_forecasts"]) {
    assert.match(m, new RegExp(`FROM ${table}[\\s\\S]{0,140}organization_id = \\$\\{organizationId\\}`), table);
  }
  const c = read(CASHFLOW);
  for (const table of ["dev_bank_accounts", "payroll_periods"]) {
    assert.match(c, new RegExp(`FROM ${table}[\\s\\S]{0,140}organization_id = \\$\\{organizationId\\}`), table);
  }
});

test("results are written under the processed org, never the internal default", () => {
  for (const f of [METRICS, CASHFLOW, ACTIONS]) {
    assert.doesNotMatch(read(f), /getOrganizationByCode|ARCONIQUE_DEFAULT|defaultOrg/, f);
  }
  assert.match(read(ACTIONS), /organizationId: args\.organizationId/);
  assert.match(read(METRICS), /persistExecutiveSnapshot\(\{\s*organizationId,/);
  assert.match(read(CASHFLOW), /insert\(cashflowForecasts\)\.values\(\{\s*organizationId,/);
});
