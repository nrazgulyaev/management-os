import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { commissionAsOf, nextScheduledCommission, toAsOfDate } from "../src/features/owners/commission-pure";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const rates = [
  { commissionPct: 0.2, effectiveFrom: "2026-01-01" },
  { commissionPct: 0.25, effectiveFrom: "2026-12-11" },
  { commissionPct: 0.18, effectiveFrom: "2027-03-01" },
];

test("rate in force on the period's first day; mid-month change starts next month", () => {
  assert.equal(commissionAsOf(rates, "2026-12-01", null), 0.2); // December keeps 20%
  assert.equal(commissionAsOf(rates, "2027-01-01", null), 0.25); // January gets 25%
  assert.equal(commissionAsOf(rates, "2027-03-01", null), 0.18);
});

test("past periods never pick up a later rate", () => {
  assert.equal(commissionAsOf(rates, "2026-06-01", null), 0.2);
});

test("before the first dated change → legacy value; nothing → null (caller defaults 20%)", () => {
  assert.equal(commissionAsOf([{ commissionPct: 0.3, effectiveFrom: "2027-01-01" }], "2026-12-01", 0.15), 0.15);
  assert.equal(commissionAsOf([], "2026-12-01", null), null);
  assert.equal(commissionAsOf([], "2026-12-01", 0.22), 0.22);
});

test("next scheduled change and as-of normalisation", () => {
  assert.deepEqual(nextScheduledCommission(rates, "2026-12-20"), rates[2]);
  assert.equal(nextScheduledCommission(rates, "2027-03-01"), null);
  assert.equal(toAsOfDate("2026-12"), "2026-12-01");
  assert.equal(toAsOfDate("2026-12-01T00:00:00Z"), "2026-12-01");
});

test("every statement, the monthly run included, uses the saved settings", () => {
  const settings = read("src/features/finance/statement-settings.ts");
  const at = settings.indexOf("export const STATEMENT_SETTINGS_DEFAULTS");
  const defaults = settings.slice(at, settings.indexOf("};", at));
  // What a company that saved nothing has always had.
  for (const line of ['revenueSource: "bookings"', 'taxMode: "formula"', "taxPct: 11", "reservePct: 3", "mgmtPct: 20", 'mgmtBase: "gross"', 'statementCurrency: "IDR"']) assert.ok(defaults.includes(line), line);
  // One place reads them, and nobody passes settings of their own.
  const gen = read("src/features/finance/statement-generator.ts");
  assert.equal(gen.match(/getStatementSettings\(/g)?.length, 1);
  assert.doesNotMatch(gen, /settingsOverride/);
  assert.doesNotMatch(read("src/app/api/cron/statements-monthly/route.ts"), /settingsOverride/);
});

test("the engine resolves the owner's DATED commission", () => {
  const gen = read("src/features/finance/statement-generator.ts");
  assert.match(gen, /resolveOwnerCommissionAsOf\(\s*db,\s*input\.organizationId,\s*input\.ownerId/);
  assert.doesNotMatch(read("src/app/api/cron/statements-monthly/route.ts"), /SELECT o\.commission_pct/);
});

test("Edit commission writes a dated, org-scoped rate", () => {
  const src = read("src/features/owners/actions.ts");
  const fn = src.slice(src.indexOf("export async function recordCommissionChangeAction"));
  const body = fn.slice(0, fn.indexOf("\nexport async function", 10));
  assert.match(body, /insert\(ownerCommissionRates\)/);
  assert.match(body, /organizationId,\s*\n\s*ownerId: d\.ownerId/);
  assert.match(body, /onConflictDoUpdate/);
});
