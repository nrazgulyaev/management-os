import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deriveAdminFlags } from "../src/features/auth/require-super-admin-pure";
import { hasPermission, type CurrentUserContext } from "../src/features/auth/permission-matrix";
import { decideProductAccess, portalAllowedForProducts } from "../src/features/auth/products-access-pure";

const ADMINS = "ops@arconique.com";
const SUPPORT = "help@arconique.com";

test("super_admin role alone = organisation admin, not platform operator", () => {
  assert.deepEqual(deriveAdminFlags(["super_admin"], "boss@tenant.com", ADMINS, SUPPORT), {
    isOrgAdmin: true,
    isSuperAdmin: false,
  });
});

test("role + admin or support allowlist = platform operator", () => {
  assert.equal(deriveAdminFlags(["super_admin"], "OPS@arconique.com", ADMINS, SUPPORT).isSuperAdmin, true);
  assert.equal(deriveAdminFlags(["super_admin"], SUPPORT, ADMINS, SUPPORT).isSuperAdmin, true);
});

test("allowlisted email without the role is nothing; unset lists fail closed", () => {
  assert.deepEqual(deriveAdminFlags(["accountant"], ADMINS, ADMINS, SUPPORT), { isOrgAdmin: false, isSuperAdmin: false });
  assert.equal(deriveAdminFlags(["super_admin"], ADMINS, undefined, undefined).isSuperAdmin, false);
});

const ctx = (over: Partial<CurrentUserContext>): CurrentUserContext => ({
  mode: "live",
  appUser: { id: "u", email: "e", fullName: "f", status: "active", organizationId: "o" },
  roles: ["super_admin"],
  isInternal: true,
  isSuperAdmin: false,
  ...over,
});

test("org admin has every in-org permission but not platform-only ones", () => {
  const orgAdmin = ctx({ isOrgAdmin: true });
  assert.equal(hasPermission(orgAdmin, "finance.write"), true);
  assert.equal(hasPermission(orgAdmin, "system.read"), false);
  assert.equal(hasPermission(orgAdmin, "system_health.manage"), true);
  assert.equal(hasPermission(ctx({ isSuperAdmin: true }), "system.read"), true);
});

test("an org admin of a Management-only company cannot open Development OS", () => {
  const d = decideProductAccess({ product: "dev", productsEnabled: ["mgmt"], isSuperAdmin: false, isDemoMode: false });
  assert.equal(d.allowed, false);
  assert.equal(
    decideProductAccess({ product: "dev", productsEnabled: ["mgmt"], isSuperAdmin: true, isDemoMode: false }).allowed,
    true,
  );
});

test("portals follow their product", () => {
  assert.equal(portalAllowedForProducts("owner", ["mgmt"]), true);
  assert.equal(portalAllowedForProducts("owner", ["dev"]), false);
  assert.equal(portalAllowedForProducts("investor", ["dev"]), true);
  assert.equal(portalAllowedForProducts("investor", ["mgmt"]), false);
  assert.equal(portalAllowedForProducts("buyer", ["mgmt"]), false);
  assert.equal(portalAllowedForProducts("buyer", null), false);
});

test("portal layouts enforce their product", () => {
  assert.match(readFileSync("src/app/(owner)/owner/layout.tsx", "utf8"), /enforcePortalProduct\("owner"\)/);
  assert.match(readFileSync("src/app/(investor-portal)/investor-portal/layout.tsx", "utf8"), /enforcePortalProduct\("investor"\)/);
  assert.match(
    readFileSync("src/app/(buyer-portal)/buyer-portal/(authed)/layout.tsx", "utf8"),
    /enforcePortalProduct\("buyer", session\.organizationId\)/,
  );
});

test("the platform-only System cabinet is hidden from org admins", () => {
  const src = readFileSync("src/features/keystone/access.ts", "utf8");
  assert.match(src, /PLATFORM_ONLY_CABINETS: ReadonlySet<string> = new Set\(\["system"\]\)/);
  assert.match(src, /if \(ctx\.isOrgAdmin\) \{\n\s*return \{ allAccess: false, canSee: \(key\) => !PLATFORM_ONLY_CABINETS\.has\(key\) \};/);
});
