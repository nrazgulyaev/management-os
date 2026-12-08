/**
 * Investor portal asks investors to complete KYC until approved/overridden.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { kycPromptFor } from "../src/lib/investor-kyc/prompt";

test("not started → warning with a Start verification CTA", () => {
  const p = kycPromptFor({ kycStatus: "not_started", kycOverrideAt: null });
  assert.equal(p?.tone, "warning");
  assert.equal(p?.cta, "Start verification");
});

test("unknown/null status is treated as not started", () => {
  assert.equal(kycPromptFor({ kycStatus: null, kycOverrideAt: null })?.tone, "warning");
});

test("submitted → info, no CTA", () => {
  const p = kycPromptFor({ kycStatus: "submitted", kycOverrideAt: null });
  assert.equal(p?.tone, "info");
  assert.equal(p?.cta, null);
});

test("rejected → danger, shows the reason", () => {
  const p = kycPromptFor({ kycStatus: "rejected", kycOverrideAt: null, rejectionReason: "ID expired" });
  assert.equal(p?.tone, "danger");
  assert.match(p!.body, /ID expired/);
});

test("approved or overridden → no banner", () => {
  assert.equal(kycPromptFor({ kycStatus: "approved", kycOverrideAt: null }), null);
  assert.equal(kycPromptFor({ kycStatus: "not_started", kycOverrideAt: new Date() }), null);
});

test("banner is mounted on dashboard + capital calls with the SESSION investor id", () => {
  for (const p of [
    "src/app/(investor-portal)/investor-portal/dashboard/page.tsx",
    "src/app/(investor-portal)/investor-portal/capital-calls/page.tsx",
  ]) {
    assert.match(readFileSync(p, "utf8"), /<KycPromptBanner investorId=\{session\.investorId\} \/>/, p);
  }
  const core = readFileSync("src/lib/investor-kyc/core.ts", "utf8");
  assert.match(core, /export async function getInvestorKycPromptState/);
});
