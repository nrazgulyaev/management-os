import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("setCompanyAdminAction: admin-only, same-company target, keeps last admin, audited", () => {
  const src = read("src/features/team/company-admin-actions.ts");
  assert.match(src, /^"use server";/);
  assert.match(src, /await requirePermission\("roles\.assign"\)/);
  assert.match(src, /eq\(appUsers\.organizationId, orgId\)/);
  assert.match(src, /at least one administrator/);
  assert.match(src, /team\.company_admin\.(granted|revoked)/);
  // never trusts a client-supplied organization id
  assert.doesNotMatch(src, /organizationId:\s*z\./);
});

test("team member page shows the toggle only to company admins", () => {
  const src = read("src/app/(dashboard)/dashboard/settings/team/[user_id]/page.tsx");
  assert.match(src, /canManageCompanyAdmins = ctx\.mode === "live" && \(ctx\.isOrgAdmin \|\| ctx\.isSuperAdmin\)/);
  assert.match(src, /<CompanyAdminToggle/);
});
