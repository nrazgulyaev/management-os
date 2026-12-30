/**
 * INT-2 (Stage 10.7 audit) — production had no error tracking. Sentry is
 * wired through Next's instrumentation hooks (no build plugin unless
 * SENTRY_AUTH_TOKEN is set, because the Vercel builder is at its 8 GB cap).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");

test("server, edge and client SDKs are initialised through Next instrumentation", () => {
  const inst = read("src/instrumentation.ts");
  assert.match(inst, /import\("\.\/sentry\.server\.config"\)/);
  assert.match(inst, /import\("\.\/sentry\.edge\.config"\)/);
  // Errors go to Sentry; only the signed keep-warm sweep is left out.
  assert.match(inst, /export const onRequestError: typeof Sentry\.captureRequestError =/);
  assert.match(inst, /if \(isWarmUpRequest\([^\n]+\) return;\n  Sentry\.captureRequestError\(error, request, context\);/);
  assert.match(read("src/instrumentation-client.ts"), /Sentry\.init\(/);
  assert.ok(existsSync("src/app/global-error.tsx"));
});

test("guest data stays out of Sentry: no request bodies, no cookies, replay only on error", () => {
  const opts = read("src/lib/observability/sentry-options.ts");
  assert.match(opts, /httpBodies: \[\]/);
  assert.match(opts, /cookies: false/);
  const client = read("src/instrumentation-client.ts");
  assert.match(client, /replaysSessionSampleRate: 0,/);
  assert.match(opts, /tracesSampleRate = process\.env\.NODE_ENV === "production" \? 0\.1 : 1\.0/);
});

test("route error boundaries report to Sentry (React boundaries swallow render errors)", () => {
  assert.match(read("src/components/system/route-error-boundary.tsx"), /Sentry\.captureException\(error/);
});

test("build plugin only runs with SENTRY_AUTH_TOKEN, without build-time code injection", () => {
  const cfg = read("next.config.mjs");
  assert.match(cfg, /process\.env\.SENTRY_AUTH_TOKEN\s*\?\s*withSentryConfig\(nextConfig, sentryBuildOptions\)\s*:\s*nextConfig/);
  assert.match(cfg, /autoInstrumentAppDirectory: false/);
});

test("no temporary verification route left behind", () => {
  assert.ok(!existsSync("src/app/api/sentry-test-error/route.ts"));
});
