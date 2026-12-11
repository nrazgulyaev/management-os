import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEV_STAFF_ROLES,
  MGMT_STAFF_ROLES,
  findStaffRole,
  formatTempPassword,
  isAcceptableTempPassword,
  mustChangePassword,
  staffRoleLabel,
  staffRolesFor,
} from "../src/features/team/product-staff-roles";
import { ASSIGNABLE_INTERNAL_ROLES } from "../src/features/team/internal-roles";
import { VALID_CABINET_ROLES } from "../src/features/team/role-keys";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("each product shows only its own roles", () => {
  assert.equal(staffRolesFor("mgmt"), MGMT_STAFF_ROLES);
  assert.equal(staffRolesFor("dev"), DEV_STAFF_ROLES);
  assert.ok(findStaffRole("mgmt", "housekeeper"));
  assert.equal(findStaffRole("dev", "housekeeper"), null);
  assert.equal(findStaffRole("mgmt", "site_supervisor"), null);
});

test("every option maps to real role keys", () => {
  const internal = new Set<string>([...ASSIGNABLE_INTERNAL_ROLES, "super_admin"]);
  const cabinet = new Set<string>(VALID_CABINET_ROLES as readonly string[]);
  for (const r of [...MGMT_STAFF_ROLES, ...DEV_STAFF_ROLES]) {
    assert.ok(r.internalRole || r.cabinetRole, `${r.key} grants nothing`);
    if (r.internalRole) assert.ok(internal.has(r.internalRole), `unknown internal ${r.internalRole}`);
    if (r.cabinetRole) assert.ok(cabinet.has(r.cabinetRole), `unknown cabinet ${r.cabinetRole}`);
  }
});

test("only the company-administrator option grants super_admin, and it is admin-only", () => {
  for (const r of [...MGMT_STAFF_ROLES, ...DEV_STAFF_ROLES]) {
    if (r.internalRole === "super_admin" || r.cabinetRole === "admin") {
      assert.equal(r.key, "company_admin");
      assert.equal(r.adminOnly, true);
    }
  }
});

test("temporary passwords are strong enough and vary", () => {
  const a = formatTempPassword(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]));
  const b = formatTempPassword(new Uint8Array([200, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]));
  assert.ok(isAcceptableTempPassword(a), a);
  assert.notEqual(a, b);
  assert.equal(isAcceptableTempPassword("short1A"), false);
});

test("first-login flag is read from service-only app_metadata", () => {
  assert.equal(mustChangePassword({ app_metadata: { must_change_password: true } }), true);
  assert.equal(mustChangePassword({ app_metadata: {} }), false);
  assert.equal(mustChangePassword(null), false);
  // user_metadata is user-writable and must NOT count.
  assert.equal(mustChangePassword({ user_metadata: { must_change_password: true } } as never), false);
});

test("labels resolve for both taxonomies", () => {
  assert.equal(staffRoleLabel("property_manager", null), "Villa manager");
  assert.equal(staffRoleLabel(null, "site_supervisor"), "Site supervisor");
  assert.equal(staffRoleLabel("super_admin", "admin"), "Company administrator");
});

test("add-staff action: org from session, product enabled, existing accounts refused", () => {
  const src = read("src/features/team/add-staff-actions.ts");
  assert.match(src, /requirePermission\("users\.write"\)/);
  assert.match(src, /getProductsEnabledForOrg\(orgId\)/);
  assert.match(src, /must_change_password: true/);
  assert.match(src, /deleteUser\(authUserId\)/);
  assert.doesNotMatch(src, /organizationId:\s*data\./);
  assert.match(src, /eq\(appUsers\.organizationId, orgId\)/);
});

test("accepting an invitation never resets an existing login's password", () => {
  const src = read("src/features/team/actions.ts");
  const accept = src.slice(src.indexOf("export async function acceptInvitationAction"), src.indexOf("export async function resendInvitationAction"));
  assert.doesNotMatch(accept, /updateUserById\(found\.id/);
  // Cross-org safety now comes from per-organisation provisioning (0199).
  assert.match(read("drizzle/0199_multi_org_membership.sql"), /AND organization_id = p_organization_id/);
  assert.match(accept, /\$\{internalRoleKey\}::text/);
});

test("products gate forces the first-login password change", () => {
  const src = read("src/features/auth/products-access.ts");
  assert.match(src, /mustChangePassword\(await getCurrentAuthUser\(\)\)/);
  assert.match(src, /\/reset-password\?first=1/);
});
