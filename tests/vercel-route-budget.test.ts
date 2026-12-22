/** Vercel rejects deployments with more than 2,048 routes (broke prod 2026-12-20). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("next build is always followed by the server-action label strip", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(pkg.scripts.build, /next build && node scripts\/strip-server-action-labels\.mjs$/);
});

test("strip removes only the label and keeps what Next needs at runtime", async () => {
  const { stripActionLabels } = await import("../scripts/strip-server-action-labels.mjs");
  const entry = { workers: { "app/a/page": { moduleId: "1", async: false } }, layer: { "app/a/page": "rsc" }, filename: "a.ts" };
  const m = { node: { id1: { ...entry, exportedName: "save" } }, edge: {}, encryptionKey: "k" };
  assert.equal(stripActionLabels(m), 1);
  assert.deepEqual(m, { node: { id1: entry }, edge: {}, encryptionKey: "k" });
});

test("route estimate counts three routes per dynamic page", async () => {
  const { estimateRoutes } = await import("../scripts/strip-server-action-labels.mjs");
  const base = estimateRoutes({ redirects: [], headers: [], rewrites: { beforeFiles: [] }, dynamicRoutes: [] });
  const more = estimateRoutes({ redirects: [{}], headers: [], rewrites: { beforeFiles: [{}] }, dynamicRoutes: [{}, {}] });
  assert.equal(more - base, 8);
});
