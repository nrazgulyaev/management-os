import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pickActiveMembership } from "../src/features/auth/active-org-pure";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const rows = [
  { id: "b", organizationId: "org-b", status: "active", createdAt: "2026-12-02" },
  { id: "a", organizationId: "org-a", status: "active", createdAt: "2026-12-01" },
  { id: "c", organizationId: "org-c", status: "archived", createdAt: "2026-11-01" },
];

test("no cookie → oldest usable membership", () => {
  assert.equal(pickActiveMembership(rows, null)?.id, "a");
});

test("cookie selects only among the login's own usable memberships", () => {
  assert.equal(pickActiveMembership(rows, "org-b")?.id, "b");
  // A forged / foreign org id cannot select anything new.
  assert.equal(pickActiveMembership(rows, "org-evil")?.id, "a");
  // An archived membership cannot be re-activated through the cookie.
  assert.equal(pickActiveMembership(rows, "org-c")?.id, "a");
});

test("all memberships unusable → still resolves (suspended handling) ; none → null", () => {
  assert.equal(pickActiveMembership([rows[2]], null)?.id, "c");
  assert.equal(pickActiveMembership([], "org-a"), null);
});

test("migration 0199 makes uniqueness per organisation and provisioning per org", () => {
  const sql = read("drizzle/0199_multi_org_membership.sql");
  assert.match(sql, /DROP CONSTRAINT IF EXISTS app_users_auth_user_id_key/);
  assert.match(sql, /DROP CONSTRAINT IF EXISTS app_users_email_key/);
  assert.match(sql, /UNIQUE \(auth_user_id, organization_id\)/);
  assert.match(sql, /UNIQUE \(email, organization_id\)/);
  assert.match(sql, /WHERE auth_user_id = p_auth_user_id\s+AND organization_id = p_organization_id/);
});

test("identity resolvers go through the active membership", () => {
  assert.match(read("src/features/auth/base-context.ts"), /getActiveAppUserRow\(\)/);
  assert.match(read("src/features/auth/current-user.ts"), /getActiveAppUserRow\(\)/);
});

test("switching company verifies membership and respects a pending MFA challenge", () => {
  const src = read("src/features/auth/switch-org-actions.ts");
  assert.match(src, /getMyMemberships\(\)/);
  assert.match(src, /You are not a member of that company/);
  assert.match(src, /anyMembershipMfaPending\(\)/);
  assert.match(read("src/features/security-baseline/mfa-gate.ts"), /anyMembershipMfaPending\(\)/);
});

test("adding an existing login never touches its password", () => {
  const src = read("src/features/team/add-staff-actions.ts");
  const existingBranch = src.slice(src.indexOf("if (existingAuthId) {"), src.indexOf('if (data.mode === "invite")'));
  assert.doesNotMatch(existingBranch, /updateUserById|password/);
  assert.match(existingBranch, /provisionMembership\(/);
});
