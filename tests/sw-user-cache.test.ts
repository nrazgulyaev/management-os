// Wave 11: the PWA service worker must not leak one user's cached pages to the
// next user on a shared device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sw = readFileSync("public/sw.js", "utf8");

test("sw: cache version bumped past v1 (purges caches that served stale authenticated pages)", () => {
  assert.match(sw, /const CACHE_VERSION = "arconique-v(\d+)"/);
  const v = Number(/arconique-v(\d+)/.exec(sw)![1]);
  assert.ok(v >= 2);
});

test("sw: identity changes (sign-out, Supabase token/logout) drop the dynamic cache", () => {
  assert.match(sw, /\/auth\/sign-out/);
  assert.match(sw, /auth\\\/v1\\\/\(token\|logout\)/);
  assert.match(sw, /isIdentityChange\(request, url\)\) \{\s*event\.waitUntil\(caches\.delete\(DYNAMIC_CACHE\)\)/);
});

test("sw: pages/RSC are network-first (cache only as offline fallback)", () => {
  assert.match(sw, /isPageRequest\(request, url\)\) \{\s*event\.respondWith\(networkFirst\(request, DYNAMIC_CACHE\)\)/);
});

test("sw: field-op / photo IndexedDB queues are not cleared on identity change", () => {
  const clearBlock = sw.slice(sw.indexOf("function isIdentityChange"), sw.indexOf('self.addEventListener("fetch"'));
  assert.doesNotMatch(clearBlock, /indexedDB\.deleteDatabase/);
});

test("sw: the install-time (sign-out surviving) cache holds public files only", () => {
  assert.match(sw, /const STATIC_ASSETS = \["\/manifest\.json"\];/);
});

test("sw: the sign-in page drops the previous user's cached pages", () => {
  assert.match(sw, /url\.pathname === "\/login"[\s\S]{0,200}caches\.delete\(DYNAMIC_CACHE\)/);
});
