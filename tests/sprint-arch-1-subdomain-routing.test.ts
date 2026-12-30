/**
 * Sprint ARCH-1 — host-aware subdomain routing acceptance.
 *
 * The pure routing helpers. What `middleware()` does with them on each
 * address is covered by tests/platform-separation.test.ts.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE =
  typeof __dirname !== "undefined"
    ? __dirname
    : dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");

function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), "utf8");
}

// ============================================================================
// detectPathProduct — unique-prefix routing
// ============================================================================

test("arch-1 — detectPathProduct routes unique paths to the canonical product", async () => {
  const { detectPathProduct } = await import("../src/middleware");
  assert.equal(detectPathProduct("/dashboard"), "management");
  assert.equal(detectPathProduct("/dashboard/finance/expenses"), "management");
  assert.equal(detectPathProduct("/owner"), "management");
  assert.equal(detectPathProduct("/field"), "management");
  assert.equal(detectPathProduct("/stay/abc"), "management");
  assert.equal(detectPathProduct("/development-os"), "development");
  assert.equal(detectPathProduct("/development-os/cabinets/x"), "development");
  assert.equal(detectPathProduct("/investor-portal"), "development");
  assert.equal(detectPathProduct("/buyer-portal"), "development");
  assert.equal(detectPathProduct("/vendor/service/abc"), "development");
  assert.equal(detectPathProduct("/pricing"), "subscription");
  assert.equal(detectPathProduct("/products"), "subscription");
  assert.equal(detectPathProduct("/portfolio"), "subscription");
  assert.equal(detectPathProduct("/case-studies"), "subscription");
  assert.equal(detectPathProduct("/platform"), "platform");
  assert.equal(detectPathProduct("/platform/organizations"), "platform");
});

test("arch-1 — detectPathProduct returns null for shared paths (login, legal, etc.)", async () => {
  const { detectPathProduct } = await import("../src/middleware");
  // /login appears under all 4 products → shared, no canonical owner.
  assert.equal(detectPathProduct("/login"), null);
  assert.equal(detectPathProduct("/accept-invitation"), null);
  assert.equal(detectPathProduct("/no-product-access"), null);
});

test("arch-1 — detectPathProduct returns null for unrecognised paths", async () => {
  const { detectPathProduct } = await import("../src/middleware");
  assert.equal(detectPathProduct("/random-route"), null);
  assert.equal(detectPathProduct("/foo/bar"), null);
});

// ============================================================================
// isLocalOrPreviewHost — cross-product redirect bypass
// ============================================================================

test("arch-1 — isLocalOrPreviewHost matches localhost + 127.0.0.1 + *.localhost + *.vercel.app", async () => {
  const { isLocalOrPreviewHost } = await import("../src/middleware");
  assert.equal(isLocalOrPreviewHost("localhost"), true);
  assert.equal(isLocalOrPreviewHost("localhost:3000"), true);
  assert.equal(isLocalOrPreviewHost("127.0.0.1"), true);
  assert.equal(isLocalOrPreviewHost("management.localhost"), true);
  assert.equal(isLocalOrPreviewHost("management.localhost:3000"), true);
  assert.equal(isLocalOrPreviewHost("arconique-management-git-abc.vercel.app"), true);
  assert.equal(isLocalOrPreviewHost("preview.vercel.app"), true);
});

test("arch-1 — isLocalOrPreviewHost rejects production hosts", async () => {
  const { isLocalOrPreviewHost } = await import("../src/middleware");
  assert.equal(isLocalOrPreviewHost("arconique.com"), false);
  assert.equal(isLocalOrPreviewHost("management.arconique.com"), false);
  assert.equal(isLocalOrPreviewHost("development.arconique.com"), false);
  assert.equal(isLocalOrPreviewHost("subscription.arconique.com"), false);
  assert.equal(isLocalOrPreviewHost("platform.arconique.com"), false);
  assert.equal(isLocalOrPreviewHost("acme.arconique.com"), false);
});

// ============================================================================
// Canonical landing routes — HF-13
// ============================================================================

test("hf-13 — canonical /products/<slug> landings exist (Tasks 3+4 ports)", () => {
  assert.ok(
    existsSync(
      resolve(ROOT, "src/app/(public)/products/management-os/page.tsx"),
    ),
    "missing /products/management-os page (Tasks 3 port)",
  );
  assert.ok(
    existsSync(
      resolve(ROOT, "src/app/(public)/products/development-os/page.tsx"),
    ),
    "missing /products/development-os page (Tasks 4 port)",
  );
});

test("hf-13 — ARCH-1 /landing/<slug> placeholder pages retired", () => {
  // Confirm the placeholder directories are gone — they're no longer
  // reachable now that `/` rewrites land on /products/<slug>.
  assert.ok(
    !existsSync(resolve(ROOT, "src/app/landing/management-os/page.tsx")),
    "stale /landing/management-os placeholder still present",
  );
  assert.ok(
    !existsSync(resolve(ROOT, "src/app/landing/development-os/page.tsx")),
    "stale /landing/development-os placeholder still present",
  );
});
