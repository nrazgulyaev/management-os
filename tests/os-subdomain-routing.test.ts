import { test } from "node:test";
import assert from "node:assert/strict";

// os.arconique.com (2026-12) — the public website.
import {
  detectProductSubdomain as _detect,
  extractTenantSlug as _tenantSlug,
  isPathAllowedOnProduct as _allowed,
} from "../src/middleware";

test("os.arconique.com resolves to the subscription surface, not a tenant", () => {
  assert.equal(_detect("os.arconique.com"), "subscription");
  assert.equal(_detect("os.localhost:3000"), "subscription");
  assert.equal(_tenantSlug("os.arconique.com"), null);
});

test("new marketing pages are allowed on the marketing surface", () => {
  for (const p of ["/bundle", "/ai", "/demo", "/security", "/customers", "/products/management-os/owner-portal"]) {
    assert.equal(_allowed("subscription", p), true, p);
  }
});

