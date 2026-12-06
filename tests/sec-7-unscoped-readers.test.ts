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
import { readFileSync, readdirSync } from "node:fs";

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

test("SEC-7: every AI run writer stamps the organisation (whole src/ scan)", () => {
  const missing: string[] = [];
  let writers = 0;
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(e.name)) {
        const s = read(p);
        for (const m of s.matchAll(/\.insert\(\s*aiAssistantRuns\s*\)/g)) {
          writers += 1;
          const block = s.slice(m.index! + m[0].length, m.index! + m[0].length + 300).split(".returning")[0]!;
          if (!block.includes("organizationId")) missing.push(`${p}:${s.slice(0, m.index).split("\n").length}`);
        }
      }
    }
  };
  walk("src");
  assert.ok(writers >= 17, `found only ${writers} writers`);
  assert.deepEqual(missing, []);
});

test("SEC-7: resource-conflict alerts carry the pool's org and are unique per org", () => {
  const s = read("src/lib/development/server/cron/resource-conflict-detector-job.ts");
  assert.match(s, /listJobOrganizationIds\(\)/);
  assert.match(s, /p\.organization_id = a\.organization_id/);
  assert.match(s, /INSERT INTO risk_radar_alerts \(\s*organization_id, alert_code/);
  assert.match(s, /'ALERT-RESCONFLICT-' \|\| c\.resource_code \|\| '-' \|\| left\(c\.organization_id::text, 8\)/);
});
