import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("investor costs are scoped to his active commitments AND his organisation", () => {
  const src = read("src/features/investor-portal/investor-costs.ts");
  assert.match(src, /WHERE p\.organization_id = \$\{orgId\}::uuid/);
  assert.match(src, /cc\.investor_id = \$\{ctx\.investorId\}::uuid/);
  assert.match(src, /cc\.status = 'active'/);
  // every money table filtered by the org
  assert.ok((src.match(/organization_id = \$\{orgId\}::uuid/g) ?? []).length >= 6);
  assert.doesNotMatch(src, /^"use server"/m, "read model, not an RPC");
});

test("costs page uses the signed-in investor's context (no ids from the URL)", () => {
  const page = read("src/app/(investor-portal)/investor-portal/costs/page.tsx");
  assert.match(page, /getCurrentInvestorContext\(\)/);
  assert.match(page, /investorId: ctx\.investorId,\s*organizationId: ctx\.organizationId/);
  assert.doesNotMatch(page, /searchParams|params/);
});

test("Project costs is in the investor menu, and there is only one menu", () => {
  assert.match(read("src/components/layout/investor-shell.tsx"), /investorSections\(/);
  assert.match(read("src/components/investor-portal/portal-shell.tsx"), /\/investor-portal\/costs/);
});
