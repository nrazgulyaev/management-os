/**
 * PROD-1 / PROD-10 (Stage 10.7 audit) — raw SQL referencing columns and
 * tables that never existed in production. Each failure was swallowed by a
 * `.catch(() => [])`, so 6 of 9 Dev OS cabinets rendered empty over real
 * data and the Mgmt concierge panels could never show anything.
 * Verified against prod with EXPLAIN (read-only).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const C = "src/lib/development/server/cabinets/";

test("projects.project_code never existed — cabinets use projects.slug", () => {
  for (const f of [
    C + "dev-overview-queries.ts", C + "cfo-cabinet-queries.ts", C + "procurement-cabinet-queries.ts",
    C + "project-manager-cabinet-queries.ts", C + "site-supervisor-cabinet-queries.ts",
    C + "site-supervisor-capture-actions.ts", "src/lib/development/server/workspace/workspace-queries.ts",
  ]) {
    assert.doesNotMatch(read(f), /\bp\.project_code\b/, f);
  }
  assert.match(read(C + "dev-overview-queries.ts"), /p\.slug\s+AS project_code/);
});

test("risk_register never existed — PM cabinet counts open project_risks", () => {
  const s = read(C + "project-manager-cabinet-queries.ts");
  assert.doesNotMatch(s, /\brisk_register\b/);
  assert.match(s, /FROM project_risks WHERE project_risks\.organization_id = \$\{orgId\} AND closed_at IS NULL/);
});

test("material_deliveries has delivery_date only; site_reports has reported_by", () => {
  assert.doesNotMatch(read(C + "procurement-cabinet-queries.ts"), /\bactual_delivery_date\b/);
  const ss = read(C + "site-supervisor-cabinet-queries.ts");
  assert.doesNotMatch(ss, /FROM material_deliveries[\s\S]{0,120}expected_delivery_date/);
  assert.doesNotMatch(ss, /\bcreated_by = \$\{userId\}/);
});

test("warehouse summary no longer reads the non-existent qa_qc_issues.related_entity_type", () => {
  assert.doesNotMatch(read(C + "warehouse-cabinet-queries.ts"), /related_entity_type = 'material'/);
});

test("concierge panels read the real columns", () => {
  const s = read("src/features/guest-ai-concierge/concierge-cabinet-queries.ts");
  assert.doesNotMatch(s, /\bs\.language\b|\bh\.session_id\b|\bh\.summary\b|\bm\.body\b/);
  assert.match(s, /h\.guest_ai_concierge_session_id/);
  assert.match(s, /h\.guest_summary/);
  assert.match(s, /m\.content\s+AS body/);
});

test("crons read the real columns", () => {
  const adv = read("src/lib/development/server/cron/project-cycle-advisory-job.ts");
  assert.doesNotMatch(adv, /p\.expected_handover|p\.construction_progress_pct/);
  assert.match(adv, /p\.target_handover_date/);
  assert.doesNotMatch(read("src/lib/development/server/cron/vendor-performance-job.ts"), /vv\.contact_id\b/);
  assert.doesNotMatch(read("src/lib/development/server/cron/risk-radar-weekly-job.ts"), /WHEN tax_classification IS NOT NULL/);
});

test("second sweep: workforce table, public API villas, owner-stay policy, delivery bridge", () => {
  const ss = read("src/lib/development/server/cabinets/site-supervisor-cabinet-queries.ts");
  assert.doesNotMatch(ss, /\bsite_report_workforce\b/);
  assert.match(ss, /FROM site_workforce_logs srw/);
  const api = read("src/app/api/v1/projects/[id]/route.ts");
  assert.doesNotMatch(api, /FROM villas[\s\S]{0,120}organization_id = \$\{auth\.organizationId\}/);
  assert.match(read("src/features/owner-portal/owner-portal-queries.ts"), /SELECT os\.villa_id, v\.project_id/);
  const bridge = read("src/lib/development/server/site-finance-bridge.ts");
  assert.doesNotMatch(bridge, /max\(po\.project_id\) AS project_id/);
  assert.match(bridge, /max\(po\.project_id::text\)::uuid AS project_id/);
});
