/**
 * Stage 10.7 Phase 3 #5 — honest UI.
 *  - No internal build-stage labels ("Stage 2.1", "Sprint 4.5", "10.6.D.2")
 *    in user-visible copy.
 *  - Integration cards only claim "Verified" after a real call.
 *  - The storage page lists every bucket the code uses.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(p, "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e)) out.push(p);
  }
  return out;
}

const stripComments = (src: string) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const STAGE_LABEL = /\b(Stage [0-9]+(\.[0-9A-Z]+)*|Sprint [0-9]+\.[0-9]+|Phase [0-9]+\.[0-9]+|10\.6\.[A-Z])\b/;

test("no build-stage labels in user-visible copy", () => {
  const hits: string[] = [];
  for (const root of ["src/app", "src/components", "src/features"]) {
    for (const f of walk(root)) {
      const lines = stripComments(read(f)).split("\n");
      lines.forEach((l, i) => {
        if (STAGE_LABEL.test(l)) hits.push(`${f}:${i + 1}: ${l.trim()}`);
      });
    }
  }
  assert.deepEqual(hits, []);
});

test("integration catalog does not claim Google sign-in or Stripe Connect", () => {
  const page = read("src/app/(dashboard)/dashboard/settings/integrations/page.tsx");
  assert.doesNotMatch(page, /Google OAuth|Google sign-in|Stripe Connect/);
  assert.doesNotMatch(page, /OpenAI \/ Gemini/);
  assert.match(page, /stripe_billing: \{[\s\S]*?scope: "platform"/);
  assert.doesNotMatch(read("src/lib/integrations/platform-trust.ts"), /Google OAuth/);
});

test("probes without a live call report 'configured', never 'Verified'", () => {
  const src = read("src/lib/integrations/platform-test-actions.ts");
  const none = src.slice(src.indexOf('case "none":'), src.indexOf("async function probeAnthropic"));
  assert.match(none, /mode: "configured"/);
  assert.doesNotMatch(none, /mode: "live"/);
  assert.match(src, /case "storage":\s*return probeStorage\(\);/);
  assert.match(read("src/lib/integrations/platform-trust.ts"), /key: "document_storage",[\s\S]*?probe: "storage"/);
  const card = read("src/app/(dashboard)/dashboard/settings/integrations/_platform-integration-card.tsx");
  assert.match(card, /result\.mode === "configured"\s*\?\s*"Configured"/);
});

test("storage inventory lists every bucket constant in code", async () => {
  const { listBuckets } = await import("../src/features/system/storage-overview");
  const names = new Set(listBuckets().map((b: { name: string }) => b.name));
  const found = new Set<string>();
  for (const f of walk("src")) {
    for (const m of read(f).matchAll(/const [A-Z_]*BUCKET[A-Z_]*\s*=\s*"([a-z0-9-]+)"/g)) found.add(m[1]);
  }
  assert.ok(found.size >= 8, `found ${found.size}`);
  for (const b of found) assert.ok(names.has(b), `${b} missing from storage overview`);
  assert.match(read("src/app/(dashboard)/dashboard/system/storage/page.tsx"), /getStorageBucketHealth\(\)/);
});

test("Phase 3 #7: no redirect-only pages under a loading boundary (React #310)", () => {
  const cfg = read("next.config.mjs");
  for (const src of [
    "/development-os/inventory",
    "/development-os/procurement",
    "/development-os/quantity-surveying",
    "/development-os/marketing/campaigns/new",
    "/development-os/marketing/lead-sources/new",
    "/development-os/marketing/manager-performance",
    "/development-os/platform",
    "/dashboard/billing",
    "/buyer-portal",
  ]) {
    assert.match(cfg, new RegExp(`source: "${src.replace(/\//g, "\\/")}", destination:`), src);
  }
  assert.match(cfg, /\.\.\.INDEX_REDIRECTS/);
  // Any page whose whole body is a literal redirect() belongs in next.config.
  const offenders = walk("src/app")
    .filter((f) => f.endsWith("page.tsx"))
    .filter((f) => {
      const body = stripComments(read(f))
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !/^(import |export const |export default function|\}|\);?$)/.test(l));
      return body.length === 1 && /^(permanentRedirect|redirect)\("[^"]+"\);?$/.test(body[0]);
    });
  assert.deepEqual(offenders, []);
  const mc = read("src/app/(development-app)/development-os/cabinets/my-cabinet/route.ts");
  assert.match(mc, /NextResponse\.redirect\(/);
  assert.match(mc, /resolveLandingPageForUserId\(me\.id\)/);
});
