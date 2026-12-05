/**
 * SEC-7 — readers outside the page layer that ignored the organisation:
 *   - getFundPositions (/development-os/investors/waterfall) listed every
 *     tenant's LPs and commitments;
 *   - /development-os/settings/ai-usage showed the "first active org"'s
 *     quota/usage to everyone, and AI-run readers included NULL-org runs
 *     (several writers never stamped the org, so those runs leaked to all);
 *   - the resource-conflict cron inserted risk alerts without an org
 *     (NOT NULL in prod → the statement failed whenever a conflict existed).
 * The warehouse cabinet summary was already scoped by SEC-2b.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");

test("SEC-7: fund positions take the caller's org and scope every table", () => {
  const s = read("src/lib/development/server/investor-fund-positions.ts");
  assert.match(s, /getFundPositions\(organizationId: string\)/);
  for (const col of ["cc.organization_id", "i.organization_id", "p.organization_id"]) {
    assert.ok(s.includes(`${col} = \${organizationId}`), col);
  }
  assert.match(s, /status = 'received'\s+AND organization_id = \$\{organizationId\}/);
  const page = read("src/app/(development-app)/development-os/investors/waterfall/page.tsx");
  assert.match(page, /await getFundPositions\(organizationId\)/);
  assert.match(page, /const organizationId = await requireOrgId\(\)/);
});

test("SEC-7: AI usage is the caller's org only — no first-active-org, no NULL-org runs", () => {
  const page = read("src/app/(development-app)/development-os/settings/ai-usage/page.tsx");
  assert.doesNotMatch(page, /eq\(organizations\.isActive, true\)/);
  assert.match(page, /eq\(organizations\.id, callerOrgId\)/);
  const usage = read("src/lib/development/server/ai-usage.ts");
  assert.doesNotMatch(usage, /isNull\(aiAssistantRuns\.organizationId\)/);
  assert.equal((usage.match(/eq\(aiAssistantRuns\.organizationId, orgId\)/g) ?? []).length, 3);
});

test("SEC-7: every AI run writer stamps the organisation", () => {
  const files: Array<[string, number]> = [
    ["src/lib/development/ai/translator.ts", 3],
    ["src/lib/development/ai/construction-supervisor.ts", 2],
    ["src/lib/development/ai/photo-analyst.ts", 2],
    ["src/lib/development/server/lead-actions.ts", 2],
  ];
  for (const [f, n] of files) {
    const s = read(f);
    const blocks = s.split(/\.insert\(aiAssistantRuns\)/).slice(1);
    assert.equal(blocks.length, n, f);
    for (const b of blocks) {
      assert.match(b.slice(0, 200), /organizationId/, `${f}: run insert without organizationId`);
    }
  }
});

test("SEC-7: resource-conflict alerts carry the pool's org and are unique per org", () => {
  const s = read("src/lib/development/server/cron/resource-conflict-detector-job.ts");
  assert.match(s, /listJobOrganizationIds\(\)/);
  assert.match(s, /p\.organization_id = a\.organization_id/);
  assert.match(s, /INSERT INTO risk_radar_alerts \(\s*organization_id, alert_code/);
  assert.match(s, /'ALERT-RESCONFLICT-' \|\| c\.resource_code \|\| '-' \|\| left\(c\.organization_id::text, 8\)/);
});
