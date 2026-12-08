/**
 * Phase 4 #5 - AI agents on the scheduler: honest status derivation, model-id
 * validation (F3), and the wiring (per-org resolution in the runner, unified
 * ledger, dry-run applies to the platform key only, hubs read real state,
 * dev-OS pages org-scoped).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  deriveAgentStatus,
  isValidModelId,
} from "../src/features/ai-agents/agent-config-keys";

const read = (p: string) => readFileSync(p, "utf8");
const base = {
  planAllows: true,
  enabled: true,
  hasOrgKey: false,
  platformKeyPresent: false,
  platformDryRun: false,
};

test("status: not in plan beats everything", () => {
  assert.equal(
    deriveAgentStatus({ ...base, planAllows: false, hasOrgKey: true }),
    "not_in_plan",
  );
});

test("status: disabled by org -> off (even with a key)", () => {
  assert.equal(deriveAgentStatus({ ...base, enabled: false, hasOrgKey: true }), "off");
});

test("status: an org key is live even when the platform is in dry-run", () => {
  assert.equal(
    deriveAgentStatus({ ...base, hasOrgKey: true, platformDryRun: true }),
    "live",
  );
});

test("status: platform key in AI_DRY_RUN -> dry_run; live otherwise; none -> no_key", () => {
  assert.equal(
    deriveAgentStatus({ ...base, platformKeyPresent: true, platformDryRun: true }),
    "dry_run",
  );
  assert.equal(deriveAgentStatus({ ...base, platformKeyPresent: true }), "live");
  assert.equal(deriveAgentStatus(base), "no_key");
});

test("model id: accepts real ids, rejects e-mail / URL / spaces (F3)", () => {
  for (const ok of ["claude-sonnet-4-5", "gpt-4o-mini", "gemini-1.5-pro", "llama3:70b"]) {
    assert.ok(isValidModelId(ok), ok);
  }
  for (const bad of ["nrazgulyaev@gmail.com", "https://x.y", "my model", "", "a", "-bad"]) {
    assert.ok(!isValidModelId(bad), bad);
  }
});

test("F3: provider actions validate the model server-side; form disables autofill", () => {
  const act = read("src/features/ai-agents/agent-provider-actions.ts");
  assert.match(act, /MODEL_ID_PATTERN\.test/);
  const form = read(
    "src/app/(dashboard)/dashboard/settings/ai-agents/[agent_key]/provider-config-form.tsx",
  );
  assert.match(form, /name="ai-model-id"/);
  assert.match(form, /autoComplete="off"/);
});

test("AI_DRY_RUN blocks the platform key only (Anthropic provider)", () => {
  const src = read("src/lib/ai/providers/anthropic.ts");
  assert.match(src, /if \(!this\.apiKeyOverride && isAiDryRun\(\)\)/);
  assert.match(src, /if \(this\.apiKeyOverride\) return true;/);
});

test("runner: per-org plan + enabled + key resolution, org passed down, no default org", () => {
  const src = read("src/lib/development/server/ai/agent-runner.ts");
  assert.match(src, /organizationId: string;/);
  assert.match(src, /planAllowsAgent\(orgId, args\.agentKey\)/);
  assert.match(src, /loadOrgAgentRuntimeConfig\(orgId, args\.agentKey\)/);
  assert.match(src, /hasOrgKey \|\| \(platformKeyPresent\(\) && !isAiDryRun\(\)\)/);
  assert.match(src, /status: "skipped"/);
  // preferredProvider literal kept as the platform fallback (P6.A test).
  assert.match(src, /preferredProvider \?\? "anthropic"/);
  // Budget window is org-scoped now.
  assert.match(src, /eq\(agentInvocationLog\.organizationId, organizationId\)/);
  assert.doesNotMatch(src, /process\.env\.AI_DRY_RUN === "1"/);
});

test("runner: unified ledger - scheduled runs land in ai_assistant_runs + usage", () => {
  const src = read("src/lib/development/server/ai/agent-runner.ts");
  assert.match(src, /recordScheduledRun\(/);
  assert.match(src, /bumpUsage: !dryRun/);
  const led = read("src/lib/ai/scheduled-ledger.ts");
  assert.match(led, /runType: "scheduled"/);
  assert.match(led, /bumpOrgUsage\(/);
  const exec = read("src/lib/ai/execute.ts");
  assert.match(exec, /export async function bumpOrgUsage/);
  assert.match(exec, /runType: input\.runType \?\? "manual"/);
});

test("crons iterate projects with their own organization_id and pass it down", () => {
  for (const f of [
    "src/lib/development/server/cron/daily-construction-digest-job.ts",
    "src/lib/development/server/cron/weekly-construction-plan-job.ts",
  ]) {
    const src = read(f);
    assert.match(src, /organization_id::text AS organization_id/);
    assert.match(src, /organizationId: p\.organization_id/);
  }
});

test("hubs: LIVE badge derives from readiness, not is_enabled; no 11-of-10", () => {
  const dev = read("src/lib/development/server/cabinets/ai-agents-cabinet-queries.ts");
  assert.match(dev, /resolveAgentReadiness\(/);
  const devPage = read("src/app/(development-app)/development-os/ai-agents/page.tsx");
  assert.match(devPage, /agents\.filter\(\(a\) => a\.isLive\)/);
  assert.doesNotMatch(devPage, /a\.isEnabled && !a\.notConfigured/);
  const mg = read("src/features/ai-agents/ai-hub-cabinet-queries.ts");
  assert.match(mg, /resolveAgentReadiness\(/);
  const mgPage = read("src/app/(dashboard)/dashboard/ai/page.tsx");
  assert.match(mgPage, /agents\.filter\(\(a\) => a\.isLive\)\.length/);
  assert.doesNotMatch(mgPage, /kpis\.agentsLive/);
});

test("F4: dev-OS agent pages read agent_outputs / project_ai_memory org-scoped", () => {
  const dir = "src/app/(development-app)/development-os/ai-agents";
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const f = `${dir}/${e.name}/page.tsx`;
    let src: string;
    try {
      src = read(f);
    } catch {
      continue;
    }
    if (/from\((agentOutputs|projectAiMemory)\)/.test(src)) {
      assert.match(src, /(agentOutputs|projectAiMemory)\.organizationId/, f);
    }
  }
});
