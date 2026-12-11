import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ownersSummary, slugify, validateOwnersSplit } from "../src/features/villa-handover/handover-pure";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const o = (displayName: string, sharePercent: number, email: string | null = null) => ({
  displayName,
  type: "individual" as const,
  email,
  sharePercent,
});

test("owners split must total 100%", () => {
  assert.equal(validateOwnersSplit([o("Arconique", 60), o("Artem", 40)]), null);
  assert.equal(validateOwnersSplit([o("A", 33.33), o("B", 33.33), o("C", 33.34)]), null);
  assert.match(validateOwnersSplit([o("A", 60), o("B", 30)])!, /total 100/);
  assert.match(validateOwnersSplit([])!, /at least one/);
  assert.match(validateOwnersSplit([o("A", 0), o("B", 100)])!, /between 0 and 100/);
  assert.match(validateOwnersSplit([o("", 100)])!, /name/);
  assert.match(validateOwnersSplit([o("A", 50, "x@y.com"), o("B", 50, "X@y.com")])!, /same email/);
});

test("summary and slug helpers", () => {
  assert.equal(ownersSummary([o("Arconique", 60), o("Artem", 40)]), "Arconique 60% · Artem 40%");
  assert.equal(slugify("Arconique Uluwatu — Villa 3"), "arconique-uluwatu-villa-3");
  assert.equal(slugify("!!!"), "villa");
});

test("every handover action is admin-only and org-scoped from the session", () => {
  const src = read("src/features/villa-handover/actions.ts");
  const fns = src.match(/export async function \w+/g) ?? [];
  assert.ok(fns.length >= 5);
  for (const chunk of src.split(/export async function /).slice(1)) {
    assert.match(chunk.slice(0, 400), /requireCompanyAdmin\(\)/, chunk.slice(0, 40));
  }
  assert.match(src, /orgId = await requireOrgId\(\)/);
  // Accept/decline only for handovers addressed to the caller, while pending.
  assert.match(src, /eq\(villaHandovers\.targetOrganizationId, auth\.orgId\),\s*eq\(villaHandovers\.status, "pending"\)/);
  // Cancel only the caller's own outgoing handovers.
  assert.match(src, /eq\(villaHandovers\.sourceOrganizationId, auth\.orgId\),\s*eq\(villaHandovers\.status, "pending"\)/);
  // Source villa must belong to the caller.
  assert.match(src, /eq\(projects\.organizationId, orgId\)/);
  // An existing project chosen on accept must be the receiver's.
  assert.match(src, /eq\(projects\.id, data\.projectId\), eq\(projects\.organizationId, auth\.orgId\)/);
  // Target must be a Management company and not self.
  assert.match(src, /targetProducts\?\.includes\("mgmt"\)/);
});

test("accept writes villa, owners and shares in the receiving org inside one transaction", () => {
  const src = read("src/features/villa-handover/actions.ts");
  const accept = src.slice(src.indexOf("export async function acceptHandoverAction"), src.indexOf("const declineSchema"));
  assert.match(accept, /db\.transaction\(/);
  assert.match(accept, /\.for\("update"\)/);
  assert.match(accept, /insert\(villas\)/);
  assert.match(accept, /insert\(owners\)[\s\S]*organizationId: auth\.orgId/);
  assert.match(accept, /insert\(ownershipShares\)[\s\S]*organizationId: auth\.orgId/);
});

test("migration 0200 guards self-handover and duplicate open handovers", () => {
  const sql = read("drizzle/0200_villa_handovers.sql");
  assert.match(sql, /CHECK \(source_organization_id <> target_organization_id\)/);
  assert.match(sql, /UNIQUE INDEX IF NOT EXISTS villa_handovers_one_pending_per_villa[\s\S]*WHERE status = 'pending'/);
});
