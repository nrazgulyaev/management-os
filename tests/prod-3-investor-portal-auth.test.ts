/**
 * PROD-3 (Stage 10.7 audit) — investor-portal split-brain auth. The layout
 * admitted users through an active app_users_investors grant; 14 pages used
 * getInvestorSession(), which only knew app_users.investor_id + the
 * investor_viewer role. The grant flow wrote only the latter, the seed only
 * the former, so no investor could use the whole portal.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const ACT = "src/lib/development/server/investor-access-actions.ts";

test("getInvestorSession falls back to an active investor_portal grant", () => {
  const s = read("src/lib/investor-portal/session.ts");
  assert.match(s, /return getInvestorSessionFromGrant\(db, auth\.id\)/);
  assert.match(s, /eq\(appUsersInvestors\.status, "active"\)/);
  assert.match(s, /eq\(appUsersInvestors\.grantType, "investor_portal"\)/);
  assert.match(s, /eq\(appUsers\.status, "active"\)/);
});

test("grant flow writes the grant, in the investor's org, and revoke closes it", () => {
  const s = read(ACT);
  assert.doesNotMatch(s, /organizationCode, "ARCONIQUE_DEFAULT"/);
  assert.match(s, /const investorOrgId = callerOrgId;/);
  assert.match(s, /INSERT INTO app_users_investors[\s\S]*'investor_portal', 'active'/);
  assert.match(s, /UPDATE app_users_investors\s+SET status = 'revoked'/);
});

test("grant flow refuses to convert a staff account; other companies get their own membership", () => {
  const s = read(ACT);
  // Stage 3 (0199): the collision check is scoped to THIS organisation and
  // the upsert targets (email, organization_id), so another tenant's row is
  // never touched.
  assert.match(s, /eq\(appUsers\.organizationId, investorOrgId\)/);
  assert.match(s, /target: \[appUsers\.email, appUsers\.organizationId\]/);
  assert.match(s, /if \(hasOtherRoles\)/);
  assert.match(s, /r\.key <> 'investor_viewer'/);
});

test("portal-only investors land on /investor-portal after sign-in", () => {
  const s = read("src/features/auth/actions.ts");
  assert.match(s, /else if \(await isPortalOnlyInvestor\(\)\) \{\s*\/\/[^\n]*\n[^\n]*\n\s*landingPath = "\/investor-portal";/);
  assert.match(s, /return !\(await currentUserIsStaff\(\)\);/);
});

test("investor login page no longer advertises demo accounts", () => {
  const s = read("src/app/(investor-portal)/investor-portal/login/page.tsx");
  assert.doesNotMatch(s, /andrey\.demo|singapore\.demo|dev seed/);
  assert.match(s, /href="\/login\?next=\/investor-portal"/);
});
