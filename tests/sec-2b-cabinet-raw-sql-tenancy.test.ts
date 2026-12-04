/**
 * SEC-2b (Stage 10.7 audit) — raw-SQL reads in the Dev OS cabinet query
 * modules had no organisation predicate. After SEC-2 a fresh tenant still
 * saw the internal org's latest QS anomaly on /development-os (from
 * getLatestQsAnomaly, whose comment wrongly called agent_outputs global),
 * plus every cabinet tile count (BOQs, POs, change orders, QA/QC, AI
 * outputs, inventory, site reports, sales threads).
 *
 * Rule enforced here: inside these modules, every raw sql`` template that
 * reads a tenant table must mention organization_id.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const SCHEMA_DIR = "src/lib/db/schema/";
const tenantTables = new Set<string>();
for (const f of readdirSync(SCHEMA_DIR)) {
  if (!f.endsWith(".ts")) continue;
  const s = readFileSync(SCHEMA_DIR + f, "utf8");
  for (const m of s.matchAll(/pgTable\(\s*"([a-z0-9_]+)"([\s\S]*?)\n\);/g)) {
    if (m[2].includes("organizationId:")) tenantTables.add(m[1]);
  }
}

const MODULES = [
  "dev-overview-queries", "qs-cabinet-queries", "procurement-cabinet-queries",
  "project-manager-cabinet-queries", "cfo-cabinet-queries", "warehouse-cabinet-queries",
  "site-supervisor-cabinet-queries", "sales-cabinet-queries", "ai-agents-cabinet-queries",
  "qs-variance-queries",
];

test("schema parse sanity", () => {
  for (const t of ["agent_outputs", "projects", "boq_documents", "material_purchase_orders"]) {
    assert.ok(tenantTables.has(t), t);
  }
});

test("cabinet raw SQL reading tenant tables always filters by organization_id", () => {
  const offenders: string[] = [];
  for (const name of MODULES) {
    const path = `src/lib/development/server/cabinets/${name}.ts`;
    const s = readFileSync(path, "utf8");
    for (const m of s.matchAll(/sql(?:<[^>]*>)?`([^`]*)`/g)) {
      const q = m[1];
      const used = [...q.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][a-z0-9_]*)/gi)].map((x) => x[1]).filter((t) => tenantTables.has(t));
      if (used.length && !/organization_id/i.test(q)) {
        offenders.push(`${name}:${s.slice(0, m.index).split("\n").length} (${used.join(",")})`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("getLatestQsAnomaly is org-scoped", () => {
  const s = readFileSync("src/lib/development/server/cabinets/dev-overview-queries.ts", "utf8");
  const fn = s.slice(s.indexOf("export async function getLatestQsAnomaly"));
  assert.match(fn.slice(0, 1200), /agent_outputs\.organization_id = \$\{orgId\}/);
});
