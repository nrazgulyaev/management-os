import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Platform-only agents (daily_digest_mgmt) linked to /dashboard/ai/[agentCode],
// which only accepts MGMT_AGENT_CODES → 404. Dev OS agents (daily_digest_dev)
// also leaked into the Management OS hub.
test("mgmt AI hub: platform-only agents link to their run log", () => {
  const page = readFileSync("src/app/(dashboard)/dashboard/ai/page.tsx", "utf8");
  assert.match(page, /a\.phase === "platform"\s*\?\s*`\/dashboard\/ai\/runs\?agent=\$\{encodeURIComponent\(a\.agentKey\)\}`/);
});

test("mgmt AI hub: Dev OS platform agents are left out", () => {
  const q = readFileSync("src/features/ai-agents/ai-hub-cabinet-queries.ts", "utf8");
  assert.match(q, /if \(isDevOsPlatformAgent\(code\)\) continue;/);
  assert.match(q, /return code\.endsWith\("_dev"\);/);
});
