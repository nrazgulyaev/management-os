import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBuyerInviteLink as buildSetPasswordLink } from "../src/lib/buyer-portal/invite-pure";

const ACT = readFileSync("src/lib/development/server/investor-access-actions.ts", "utf8");
const PAGE = readFileSync(
  "src/app/(development-app)/development-os/investors/[code]/grant-access/page.tsx",
  "utf8",
);
const FORMS = readFileSync(
  "src/app/(development-app)/development-os/investors/[code]/grant-access/_access-forms.tsx",
  "utf8",
);

test("set-password link lands on /auth/confirm → /reset-password with the one-time token", () => {
  const u = new URL(buildSetPasswordLink("https://app.arconique.com/", "tok+/="));
  assert.equal(u.origin + u.pathname, "https://app.arconique.com/auth/confirm");
  assert.equal(u.searchParams.get("token_hash"), "tok+/=");
  assert.equal(u.searchParams.get("type"), "recovery");
  assert.equal(u.searchParams.get("next"), "/reset-password");
});

test("sign-in-link grant actually mints a link and puts it in the email", () => {
  assert.match(ACT, /generateLink\(\{ type: "recovery", email \}\)/);
  assert.match(ACT, /parsed\.authMethod === "magic_link" && admin && authUserId/);
  assert.match(ACT, /setPasswordLink,\n\s+portalUrl/);
  // The old dead-end instruction is gone.
  assert.doesNotMatch(ACT, /magic link in your Supabase auth email/);
  assert.doesNotMatch(ACT, /письме от Supabase Auth/);
});

test("resend action: internal user, org-scoped, rate-limited, audited, link not stored", () => {
  const fn = ACT.slice(ACT.indexOf("export async function sendInvestorSignInLink"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  assert.match(body, /await requireInternalUser\(\)/);
  assert.match(body, /eq\(investors\.organizationId, organizationId\)/);
  assert.match(body, /eq\(appUsers\.organizationId, organizationId\)/);
  assert.match(body, /RATE_LIMITED_TEMPLATES/);
  assert.match(body, /templateName: "signin_link_audit"/);
  // The audit body records only ids + email status, never the link.
  assert.match(body, /body: JSON\.stringify\(\{ investorId: investor\.id, emailSent: mail\.status === "sent" \}\)/);
});

test("access status reader is org-scoped", () => {
  const fn = ACT.slice(ACT.indexOf("export async function getInvestorAccessStatus"));
  assert.match(fn, /eq\(appUsers\.investorId, investorId\), eq\(appUsers\.organizationId, organizationId\)/);
});

test("the link is returned to the form, never put in the page URL", () => {
  const grant = PAGE.slice(PAGE.indexOf("async function handleGrant"), PAGE.indexOf("async function handleRevoke"));
  assert.doesNotMatch(grant, /redirect\(/);
  assert.match(grant, /link: result\.setPasswordLink/);
  assert.match(FORMS, /^"use client";/);
  assert.match(FORMS, /navigator\.clipboard\.writeText/);
});
