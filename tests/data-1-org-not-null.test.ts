/**
 * DATA-1 (Stage 10.7 audit) — migration 0072 added organization_id to 108
 * tables; Drizzle never declared it on 12. Six are NOT NULL with no
 * default, so every Drizzle insert failed with 23502 (investor wallet
 * postings, distributions, budget lines, safety incidents, FX snapshots).
 * The six nullable ones are shared reference tables: NULL = platform seed,
 * readable by all orgs, editable only by a super admin.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const S = "src/lib/db/schema/";
const D = "src/lib/development/server/";

function tableBody(file: string, table: string): string {
  const s = read(S + file);
  const i = s.indexOf(`pgTable(\n  "${table}"`);
  assert.ok(i >= 0, `${table} not found in ${file}`);
  return s.slice(i, s.indexOf("\n);", i));
}

test("the 6 NOT NULL tables declare organizationId as notNull", () => {
  for (const [file, table] of [
    ["investor-capital.ts", "wallet_transactions"],
    ["dev-finance.ts", "dev_budget_lines"],
    ["site-operations.ts", "safety_incidents"],
    ["dev-finance.ts", "dev_fx_snapshots"],
    ["dev-finance.ts", "dev_corporate_events"],
    ["marketing.ts", "leads"],
  ]) {
    assert.match(tableBody(file, table), /organizationId: uuid\("organization_id"\)\s*\.notNull\(\)/, table);
  }
});

test("the 6 shared reference tables declare a nullable organizationId", () => {
  for (const [file, table] of [
    ["tax.ts", "tax_types"],
    ["schedule-sophistication.ts", "holiday_calendar"],
    ["marketing.ts", "marketing_lead_sources"],
    ["qa-qc.ts", "qa_qc_categories"],
    ["development.ts", "unit_types"],
    ["sales.ts", "late_fee_rules"],
  ]) {
    const body = tableBody(file, table);
    assert.match(body, /organizationId: uuid\("organization_id"\)\.references/, table);
    assert.doesNotMatch(body, /organizationId: uuid\("organization_id"\)\s*\.notNull/, table);
  }
});

test("every wallet_transactions insert stamps the org", () => {
  for (const f of ["wallet-actions.ts", "drawdown-actions.ts", "distribution-actions.ts"]) {
    const s = read(D + f);
    const inserts = s.match(/\.insert\(walletTransactions\)\s*\.values\(\{\s*organizationId,/g) ?? [];
    const all = s.match(/\.insert\(walletTransactions\)/g) ?? [];
    assert.ok(all.length > 0, f);
    assert.equal(inserts.length, all.length, f);
  }
});

test("budget line, safety incident and FX inserts stamp the org", () => {
  assert.match(read(D + "budget-actions.ts"), /\.insert\(devBudgetLines\)\s*\.values\(\{\s*organizationId: orgId,/);
  assert.match(read(D + "safety-actions.ts"), /\.insert\(safetyIncidents\)\s*\.values\(\{\s*organizationId,/);
  assert.match(read(D + "fx-actions.ts"), /organizationId = await fxSnapshotOwnerOrgId\(\)/);
  assert.match(read(D + "cron/fx-snapshot-job.ts"), /organizationId = await fxSnapshotOwnerOrgId\(\)/);
});

test("lead-source actions require staff and cannot touch other orgs' or seed rows", () => {
  const s = read(D + "lead-sources/lead-source-actions.ts");
  assert.match(s, /await requireInternalUser\(\)/);
  assert.match(s, /editableByOrg\(marketingLeadSources\.organizationId/);
  assert.doesNotMatch(s, /\.where\(eq\(marketingLeadSources\.sourceKey, sourceKey\)\)/);
  assert.match(read(D + "lead-sources/lead-source-queries.ts"), /visibleToOrg\(marketingLeadSources\.organizationId/);
});

test("shared holiday calendars are read-only for tenants", () => {
  const s = read(D + "calendar/calendar-actions.ts");
  assert.match(s, /if \(shared && !ctx\.isSuperAdmin\)/);
  assert.match(s, /organizationId: shared \? null : organizationId/);
});

test("tax type upsert cannot overwrite another org's or a platform row", () => {
  const s = read(D + "tax/tax-actions.ts");
  assert.match(s, /existing\.organizationId !== organizationId/);
  assert.match(s, /editableByOrg\(taxTypes\.organizationId/);
  assert.match(s, /visibleToOrg\(taxTypes\.organizationId, organizationId\)/);
  assert.match(read("drizzle/0188_tax_types_platform_seeds.sql"), /SET organization_id = NULL/);
});
