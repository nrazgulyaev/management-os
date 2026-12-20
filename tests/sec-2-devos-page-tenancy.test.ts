/**
 * SEC-2 (Stage 10.7 audit) — Dev OS page-level tenancy.
 *
 * 47 Dev OS page.tsx files queried tenant tables with no organisation
 * predicate (10 by id → IDOR). A brand-new tenant created through /signup
 * saw the internal org's purchase orders, AI outputs, projects and pipeline.
 * Every such query now carries `organizationId = requireOrgId()`, and the
 * tenancy guard walks src/app so this class cannot come back unnoticed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const D = "src/app/(development-app)/development-os/";
const read = (p: string) => readFileSync(D + p, "utf8");

const IDOR_PAGES = [
  "ai-agents/qs-cost-analyst/outputs/[code]/page.tsx",
  "ai-agents/procurement-analyst/outputs/[code]/page.tsx",
  "ai-agents/weekly-plan/outputs/[code]/page.tsx",
  "ai-agents/tax-assistant/outputs/[code]/page.tsx",
  "ai-agents/daily-digest/outputs/[code]/page.tsx",
  "ai-agents/marketing-assistant/outputs/[code]/page.tsx",
  "ai-agents/executive-business/outputs/[code]/page.tsx",
  "cabinets/procurement-manager/pos/[id]/page.tsx",
  "finance/commitments/[id]/page.tsx",
  "banking/[id]/page.tsx",
];

const LIST_PAGES = [
  "ai-agents/inbox/page.tsx", "ai-agents/memory/page.tsx",
  "ai-agents/qs-cost-analyst/page.tsx", "ai-agents/procurement-analyst/page.tsx",
  "ai-agents/weekly-plan/page.tsx", "ai-agents/tax-assistant/page.tsx",
  "ai-agents/daily-digest/page.tsx", "ai-agents/marketing-assistant/page.tsx",
  "ai-agents/executive-business/page.tsx", "cabinets/procurement-manager/pos/page.tsx",
  "finance/commitments/new/page.tsx", "finance/page.tsx", "reservations/page.tsx",
  "sales/page.tsx", "materials/new/page.tsx", "vendors/[code]/engagements/new/page.tsx",
  "site-reports/new/page.tsx", "safety/new/page.tsx", "qa-qc/new/page.tsx", "qa-qc/page.tsx",
  "buyers/[code]/page.tsx", "procurement/quotation-comparison/[requestCode]/page.tsx",
  "procurement/quotations/import/page.tsx", "inventory/movements/quick-entry/page.tsx",
  "channels/page.tsx", "channels/calendar/page.tsx",
  // integrations/page.tsx: no DB reads since the OTA channel card was removed (channels are Mgmt-only).
  "boq/page.tsx", "boq/new/page.tsx", "drawings/page.tsx", "drawings/new/page.tsx",
  "projects/[slug]/work-packages/new/page.tsx", "cashflow-forecast/page.tsx",
  "inventory/movements/page.tsx", "inventory/movements/new/page.tsx",
  "distributions/new/page.tsx", "productivity/log/page.tsx",
];

test("every previously-leaking Dev OS page scopes by the caller's org", () => {
  for (const p of [...IDOR_PAGES, ...LIST_PAGES]) {
    const src = read(p);
    assert.match(src, /requireOrgId/, `${p} resolves the org`);
    assert.match(src, /\.organizationId,\s*(?:await requireOrgId\(\)|orgId)\)/, `${p} filters by organizationId`);
  }
});

test("by-id detail pages wrap their id lookup with the org predicate", () => {
  for (const p of IDOR_PAGES) {
    const src = read(p);
    assert.match(
      src,
      /\.where\(and\(\s*eq\([a-zA-Z]+\.(?:id|outputCode),[^)]*\),\s*eq\([a-zA-Z]+\.organizationId, await requireOrgId\(\)\)\)\)/,
      `${p} id lookup is org-scoped`,
    );
  }
});

test("villa pickers are scoped through their project (villas has no org column)", () => {
  for (const p of ["channels/page.tsx", "channels/calendar/page.tsx", "qa-qc/new/page.tsx"]) {
    const src = read(p);
    assert.match(src, /\.innerJoin\(projects, eq\(projects\.id, villas(?:Table)?\.projectId\)\)\s*\.where\(eq\(projects\.organizationId, await requireOrgId\(\)\)\)/, p);
  }
});

test("create actions refuse foreign project / vendor / category / contact ids", () => {
  const L = "src/lib/development/server/";
  for (const [file, fn] of [
    ["vendor-actions.ts", "createVendorEngagement"],
    ["material-actions.ts", "createMaterialPO"],
    ["commitments-ledger-actions.ts", "createCommitmentLedger"],
    ["productivity/productivity-actions.ts", "recordProductivityLog"],
    ["site-report-actions.ts", "createSiteReport"],
  ] as const) {
    const src = readFileSync(L + file, "utf8");
    const body = src.slice(src.indexOf(`export async function ${fn}`));
    const assertAt = body.indexOf("await assertRefsInOrg(db, organizationId");
    const insertAt = body.indexOf(".insert(");
    assert.ok(assertAt > 0 && assertAt < insertAt, `${fn} asserts ownership before inserting`);
  }
  const helper = readFileSync(L + "org-ownership.ts", "utf8");
  for (const col of ["projects", "vendors", "contacts", "devCostCategories", "devCommitmentsLedger"]) {
    assert.match(helper, new RegExp(`eq\\(${col}\\.organizationId, organizationId\\)`), col);
  }
});

test("rate push looks up the channel connection inside the caller's org", () => {
  const src = read("channels/[connectionId]/rates/push-rates-action.ts");
  assert.match(src, /and\(eq\(channelConnections\.id, connectionId\), eq\(channelConnections\.organizationId, organizationId\)\)/);
});

test("tenancy guard walks src/app and multi-line db chains", () => {
  const src = readFileSync("scripts/tenancy-guard.mjs", "utf8");
  assert.match(src, /const ROOTS = \["src\/features", "src\/lib", "src\/app"\];/);
  assert.match(src, /const DB_RE = \/\\b\(\?:db\|tx\)\\s\*\\\.\\s\*/);
});
