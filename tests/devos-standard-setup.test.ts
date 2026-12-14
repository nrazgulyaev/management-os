import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  STANDARD_ASSET_TYPES,
  STANDARD_COST_CATEGORIES,
  missingStandardCategories,
} from "../src/lib/development/standard-setup-data";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("standard categories: unique codes, every child's parent exists and is a root", () => {
  const codes = STANDARD_COST_CATEGORIES.map((c) => c.code);
  assert.equal(new Set(codes).size, codes.length);
  for (const c of STANDARD_COST_CATEGORIES) {
    if (!c.parent) continue;
    const p = STANDARD_COST_CATEGORIES.find((x) => x.code === c.parent);
    assert.ok(p, `${c.code} parent ${c.parent}`);
    assert.equal(p!.parent, undefined);
  }
  // Codes reports key on.
  for (const k of ["LAND_PURCHASE", "MARKETING", "CONSTRUCTION", "SALE_INCOME"]) {
    assert.ok(codes.includes(k), k);
  }
});

test("missingStandardCategories: parents before children, skips existing", () => {
  const all = missingStandardCategories([]);
  assert.equal(all.length, STANDARD_COST_CATEGORIES.length);
  const firstChild = all.findIndex((c) => c.parent);
  assert.ok(all.slice(firstChild).every((c) => c.parent), "no root after a child");
  const some = missingStandardCategories(["LAND", "LAND_PURCHASE"]);
  assert.ok(!some.some((c) => c.code === "LAND" || c.code === "LAND_PURCHASE"));
  assert.ok(some.some((c) => c.code === "LAND_LEGAL"));
  assert.equal(missingStandardCategories(STANDARD_COST_CATEGORIES.map((c) => c.code)).length, 0);
});

test("standard asset types include villa; keys unique", () => {
  const keys = STANDARD_ASSET_TYPES.map((t) => t.typeKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes("villa"));
});

test("migration 0203: codes unique per company, not globally; foreign villa types repointed", () => {
  const sql = read("drizzle/0203_per_org_reference_codes.sql");
  for (const c of [
    "dev_cost_categories_category_code_key",
    "dev_bank_accounts_account_code_key",
    "asset_types_type_key_key",
  ]) {
    assert.match(sql, new RegExp(`DROP CONSTRAINT IF EXISTS ${c}`), c);
  }
  assert.match(sql, /ON public\.dev_cost_categories \(organization_id, category_code\)/);
  assert.match(sql, /ON public\.dev_bank_accounts \(organization_id, account_code\)/);
  assert.match(sql, /ON public\.asset_types \(organization_id, type_key\)/);
  assert.match(sql, /UPDATE public\.villas v/);
  // Schema mirrors it.
  assert.doesNotMatch(read("src/lib/db/schema/dev-finance.ts"), /category_code"\)\.notNull\(\)\.unique\(\)/);
  assert.doesNotMatch(read("src/lib/db/schema/asset-types.ts"), /type_key"\)\.notNull\(\)\.unique\(\)/);
});

test("villa create + handover use the company's OWN villa type", () => {
  for (const f of ["src/features/villas/actions.ts", "src/features/villa-handover/actions.ts"]) {
    const src = read(f);
    assert.match(src, /ensureOrgAssetTypeId\(db, (organizationId|auth\.orgId), "villa"\)/, f);
    assert.doesNotMatch(src, /eq\(assetTypes\.typeKey, "villa"\)/, f);
  }
  const helper = read("src/lib/development/server/standard-setup.ts");
  assert.match(helper, /eq\(assetTypes\.organizationId, organizationId\)/);
  assert.doesNotMatch(helper, /^"use server"/m, "internal helper must not be an RPC");
});

test("complex create stamps the company on its asset types", () => {
  const src = read("src/features/villas/complex-actions.ts");
  assert.match(src, /\.insert\(assetTypes\)\s*\.values\(\{[\s\S]{0,200}organizationId,/);
});

test("install action: permission-gated, org from session, mounted on both pages", () => {
  const action = read("src/lib/development/server/standard-setup-actions.ts");
  assert.match(action, /^"use server"/);
  assert.match(action, /requirePermission\("finance\.write"\)/);
  assert.match(action, /requireOrgId\(\)/);
  assert.match(action, /export async function installStandardSetupAction\(\)/, "takes no client org");
  for (const p of [
    "src/app/(development-app)/development-os/finance/categories/page.tsx",
    "src/app/(development-app)/development-os/asset-types/page.tsx",
  ]) {
    assert.match(read(p), /<InstallStandardSetupButton/, p);
  }
});

test("hidden Dev OS pages are in the sidebar", () => {
  const nav = read("src/config/navigation/development.ts");
  for (const href of [
    "/finance/transactions",
    "/finance/budget",
    "/finance/categories",
    "/finance/bank-accounts",
    "/buyers",
    "/residual-inventory",
  ]) {
    assert.match(nav, new RegExp("\\$\\{DEV\\}" + href.replace(/\//g, "\\/") + "`"), href);
    assert.ok(
      existsSync(new URL(`../src/app/(development-app)/development-os${href}/page.tsx`, import.meta.url)),
      `${href} page exists`,
    );
  }
});
