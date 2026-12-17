import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  STANDARD_CONTRACT_TEMPLATES,
  STANDARD_SALES_SCHEMES,
  validateScheme,
  validateTemplate,
  type TemplateInput,
} from "../src/lib/development/contract-setup-pure";
import { splitContractAcrossComponents } from "../src/lib/development/server/contract-helpers";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const part = (percent: number | null, extra: Partial<TemplateInput["components"][number]> = {}) => ({
  name: "P",
  componentType: "service_fee" as const,
  percent,
  taxRate: 10,
  taxBearer: "buyer" as const,
  ...extra,
});

test("standard set validates", () => {
  for (const t of STANDARD_CONTRACT_TEMPLATES) assert.ok(validateTemplate(t).ok, t.name);
  for (const s of STANDARD_SALES_SCHEMES) assert.ok(validateScheme(s).ok, s.name);
});

test("template: shares must reach 100% or leave one remainder", () => {
  const base = { name: "T", applicableTo: "off_plan" as const };
  assert.equal(validateTemplate({ ...base, components: [part(40), part(50)] }).ok, false);
  assert.equal(validateTemplate({ ...base, components: [part(40), part(null), part(null)] }).ok, false);
  assert.equal(validateTemplate({ ...base, components: [part(60), part(40), part(null)] }).ok, false, "nothing left for remainder");
  assert.equal(validateTemplate({ ...base, components: [part(0)] }).ok, false);
  assert.equal(validateTemplate({ ...base, components: [part(50, { taxBearer: "split" })] }).ok, false, "split needs seller %");
  assert.equal(validateTemplate({ ...base, name: " ", components: [part(100)] }).ok, false);
  const ok = validateTemplate({ ...base, components: [part(10), part(60), part(null)] });
  assert.ok(ok.ok);
});

test("template: 100% without remainder stores the last part as remainder (rounding-safe split)", () => {
  const v = validateTemplate({
    name: "T",
    applicableTo: "both",
    components: [part(33.33), part(33.33), part(33.34)],
  });
  assert.ok(v.ok);
  if (!v.ok) return;
  assert.deepEqual(
    v.value.components.map((c) => c.defaultAmountFormula),
    ["percent_of_total", "percent_of_total", "computed_remainder"],
  );
  // An awkward total must still split exactly.
  const split = splitContractAcrossComponents({
    totalContractValueUsdMinor: 33_333_33n,
    fxRateUsdToIdr: 15800,
    components: v.value.components.map((c, i) => ({
      id: `c${i}`,
      templateId: "t",
      sequence: c.sequence,
      componentType: c.componentType,
      componentName: c.componentName,
      defaultAmountFormula: c.defaultAmountFormula,
      defaultPercentValue: c.defaultPercentValue,
      defaultFlatAmountUsdMinor: null,
      defaultTaxRate: c.defaultTaxRate,
      defaultTaxBearer: c.defaultTaxBearer,
      defaultSplitPercent: c.defaultSplitPercent,
      description: null,
    })),
  });
  assert.equal(split.reduce((s, x) => s + x.amountUsdMinor, 0n), 33_333_33n);
});

test("scheme: payments sum to 100, triggers need their value, last is final", () => {
  const m = (percent: number, triggerType: "on_signing" | "construction_progress_pct" | "on_handover" = "on_signing", triggerValue?: number) => ({
    name: "M",
    triggerType,
    triggerValue,
    percent,
  });
  assert.equal(validateScheme({ name: "S", milestones: [m(50), m(40)] }).ok, false);
  assert.equal(validateScheme({ name: "S", milestones: [m(50), m(50, "construction_progress_pct")] }).ok, false);
  assert.equal(validateScheme({ name: "S", milestones: [m(50), m(50, "construction_progress_pct", 150)] }).ok, false);
  const v = validateScheme({ name: "S", milestones: [m(30), m(65, "construction_progress_pct", 60), m(5, "on_handover")] });
  assert.ok(v.ok);
  if (!v.ok) return;
  assert.deepEqual(v.value.milestones.map((x) => x.isFinalPayment), [false, false, true]);
  assert.equal(v.value.milestones[2].triggerValue, null);
});

test("migration 0204: templates + schemes owned by a company", () => {
  const sql = read("drizzle/0204_contract_templates_per_org.sql");
  assert.match(sql, /contract_templates ALTER COLUMN organization_id SET NOT NULL/);
  assert.match(sql, /sales_schemes ALTER COLUMN organization_id SET NOT NULL/);
  assert.match(sql, /DROP CONSTRAINT IF EXISTS contract_templates_name_key/);
  assert.match(sql, /contract_templates \(organization_id, name\)/);
  const schema = read("src/lib/db/schema/sales.ts");
  assert.doesNotMatch(schema, /name: text\("name"\)\.notNull\(\)\.unique\(\)/);
});

test("readers + convert are scoped to the company", () => {
  const q = read("src/lib/development/server/contracts.ts");
  assert.match(q, /eq\(contractTemplates\.organizationId, organizationId\)/);
  assert.match(q, /eq\(salesSchemes\.organizationId, organizationId\)/);
  assert.match(q, /inArray\(contractTemplateComponents\.templateId/);
  assert.match(q, /inArray\(salesSchemeMilestones\.salesSchemeId/);
  const a = read("src/lib/development/server/contract-actions.ts");
  const convert = a.slice(a.indexOf("export async function convertReservationToContract"), a.indexOf("const signContractSchema"));
  assert.match(convert, /await requireInternalUser\(\)/);
  assert.match(convert, /eq\(contractTemplates\.organizationId, organizationId\)/);
  assert.match(convert, /eq\(salesSchemes\.organizationId, organizationId\)/);
  assert.match(convert, /scheme\.projectId !== reservation\.projectId/);
});

test("setup actions: permission-gated, org from session, edits blocked once used", () => {
  const a = read("src/lib/development/server/contract-setup-actions.ts");
  assert.match(a, /^"use server"/);
  assert.match(a, /requirePermission\("finance\.write"\)/);
  assert.match(a, /requireOrgId\(\)/);
  assert.doesNotMatch(a, /organizationId: z\./, "no client-supplied org");
  assert.match(a, /templateInUse\(tx, organizationId, id\)/);
  assert.match(a, /schemeInUse\(tx, organizationId, id\)/);
  assert.match(a, /projectBelongsToOrg\(db, organizationId/);
  const helper = read("src/lib/development/server/contract-setup.ts");
  assert.doesNotMatch(helper, /^"use server"/m);
  // Standard one-click setup also installs the contract set.
  assert.match(read("src/lib/development/server/standard-setup-actions.ts"), /installStandardContractSet\(tx, organizationId\)/);
});

test("convert modal points to setup when nothing is configured; nav has the page", () => {
  assert.match(read("src/components/development/sales/contract-modal-form.tsx"), /\/development-os\/contracts\/setup/);
  assert.match(read("src/config/navigation/development.ts"), /\$\{DEV\}\/contracts\/setup`/);
});
