/**
 * Stage 10.7 Phase 4 #3 — investor KYC (manual review) + e-signature.
 * Pure logic + wiring asserts (the DB behaviour is covered by
 * scripts/integration/investor-kyc-esign.mts against a throwaway Postgres).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

test("canonicalJson sorts keys recursively and is whitespace free", async () => {
  const { canonicalJson } = await import("../src/lib/esign/agreement");
  assert.equal(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } }), '{"a":{"c":null,"d":[2,{"y":2,"z":1}]},"b":1}');
});

test("agreement hash is stable, hex sha-256 and term-sensitive", async () => {
  const { hashAgreementPayload } = await import("../src/lib/esign/agreement");
  const payload = {
    commitmentCode: "CMT-1",
    committedAmountMinor: "10000000",
    committedCurrency: "USD",
    committedAmountUsdMinor: "10000000",
    profitSharePercent: "12.5000",
    capitalReturnPriority: 1,
    projectId: null,
    projectName: null,
    investorLegalName: "Jane Doe",
    investorCode: "INV-1",
    agreementDate: "2026-12-08",
    termsVersion: 1 as const,
  };
  const h = hashAgreementPayload(payload);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(hashAgreementPayload({ ...payload }), h);
  assert.notEqual(hashAgreementPayload({ ...payload, profitSharePercent: "12.6000" }), h);
  assert.notEqual(hashAgreementPayload({ ...payload, investorLegalName: "Jane Roe" }), h);
});

test("signer name validation", async () => {
  const { isPlausibleSignerName, normalizeSignerName } = await import("../src/lib/esign/agreement");
  assert.equal(isPlausibleSignerName(" "), false);
  assert.equal(isPlausibleSignerName("A"), false);
  assert.equal(isPlausibleSignerName("12345"), false);
  assert.equal(isPlausibleSignerName("Nikita R."), true);
  assert.equal(normalizeSignerName("  Jane   Doe "), "Jane Doe");
});

test("consent copy never claims provider verification", async () => {
  const { INVESTOR_ESIGN_CONSENT_TEXT } = await import("../src/lib/esign/agreement");
  assert.match(INVESTOR_ESIGN_CONSENT_TEXT, /typed-name electronic signature/);
  assert.match(INVESTOR_ESIGN_CONSENT_TEXT, /not a certified or provider-verified/);
});

test("KYC required documents by entity kind", async () => {
  const r = await import("../src/lib/investor-kyc/rules");
  assert.equal(r.kycEntityKind(null), "individual");
  assert.equal(r.kycEntityKind("individual"), "individual");
  assert.equal(r.kycEntityKind("pt_pma"), "company");
  assert.deepEqual([...r.requiredKycDocKinds("individual")], ["id_document", "proof_of_address"]);
  assert.equal(r.requiredKycDocKinds("company").length, 4);
  assert.deepEqual(r.missingKycDocKinds("individual", ["id_document"]), ["proof_of_address"]);
  assert.deepEqual(r.missingKycDocKinds("individual", ["id_document", "proof_of_address"]), []);
});

test("KYC status machine", async () => {
  const r = await import("../src/lib/investor-kyc/rules");
  assert.equal(r.canSubmitKyc("not_started"), true);
  assert.equal(r.canSubmitKyc("rejected"), true);
  assert.equal(r.canSubmitKyc("submitted"), false);
  assert.equal(r.canSubmitKyc("approved"), false);
  assert.equal(r.canReviewKyc("submitted"), true);
  assert.equal(r.canReviewKyc("approved"), false);
  assert.equal(r.normalizeKycStatus("weird"), "not_started");
});

test("KYC gate: approved or override clears; everything else blocks with a clear message", async () => {
  const { kycGateDecision } = await import("../src/lib/investor-kyc/rules");
  assert.deepEqual(kycGateDecision({ kycStatus: "approved", kycOverrideAt: null }), { cleared: true, via: "approved" });
  assert.deepEqual(kycGateDecision({ kycStatus: "not_started", kycOverrideAt: new Date() }), { cleared: true, via: "override" });
  for (const s of ["not_started", "submitted", "rejected", null]) {
    const d = kycGateDecision({ kycStatus: s, kycOverrideAt: null });
    assert.equal(d.cleared, false);
    if (!d.cleared) assert.match(d.message, /KYC not approved/);
  }
});

test("KYC upload path must be server-issued for this org + investor", async () => {
  const { isIssuedKycPath, kycPathPrefix, kycValidateFile } = await import("../src/lib/investor-kyc/rules");
  const org = "11111111-1111-1111-1111-111111111111";
  const inv = "22222222-2222-2222-2222-222222222222";
  const ok = `${kycPathPrefix(org, inv)}33333333-3333-3333-3333-333333333333.pdf`;
  assert.equal(isIssuedKycPath(ok, org, inv), true);
  assert.equal(isIssuedKycPath(ok, org, "44444444-4444-4444-4444-444444444444"), false);
  assert.equal(isIssuedKycPath(`${kycPathPrefix(org, inv)}../x.pdf`, org, inv), false);
  assert.equal(isIssuedKycPath("anything/else.pdf", org, inv), false);
  assert.match(String(kycValidateFile({ type: "application/zip", size: 10 })), /Unsupported/);
  assert.match(String(kycValidateFile({ type: "application/pdf", size: 11 * 1024 * 1024 })), /limit/);
  assert.equal(kycValidateFile({ type: "image/png", size: 1024 }), null);
});

test("provider seam is manual and server-only", async () => {
  const src = read("src/lib/esign/provider.ts");
  assert.match(src, /^import "server-only";/);
  assert.match(src, /id: "manual"/);
  assert.doesNotMatch(src, /fetch\(/);
  assert.match(src, /typed_name|INVESTOR_ESIGN_METHOD_TYPED_NAME/);
});

test("migration 0195 is additive + idempotent", () => {
  const sql = read("drizzle/0195_investor_kyc_esign.sql");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS kyc_status/);
  assert.equal((sql.match(/CREATE TABLE/g) ?? []).length, 3);
  assert.equal((sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []).length, 3);
  assert.doesNotMatch(sql, /DROP (TABLE|COLUMN)/i);
  assert.match(sql, /investor_commitment_signatures_commitment_investor_unique/);
});

test("portal actions resolve the investor from the session, never from client input", () => {
  const src = read("src/lib/investor-portal/kyc-actions.ts");
  assert.match(src, /^"use server";/);
  assert.match(src, /getInvestorSession\(\)/);
  // No EXPORTED action accepts an investor / organization id from the client.
  const params = [...src.matchAll(/export async function \w+\(([^)]*)\)/g)].map((m) => m[1]).join(" ");
  assert.doesNotMatch(params, /investorId|organizationId/);
  assert.match(src, /kycPathPrefix\(scope\.organizationId, scope\.investorId\)/);
});

test("operator actions require internal user + org", () => {
  const src = read("src/lib/development/server/investor-kyc-actions.ts");
  assert.match(src, /requireInternalUser\(\)/);
  assert.match(src, /requireOrgId\(\)/);
  const params = [...src.matchAll(/export async function \w+\(([^)]*)\)/g)].map((m) => m[1]).join(" ");
  assert.doesNotMatch(params, /organizationId/);
});

test("KYC gate is wired into commitment signing, drawdown request and capital calls", () => {
  assert.match(read("src/lib/development/server/drawdown-actions.ts"), /assertInvestorKycCleared\(tx, organizationId, commitment\.investorId\)/);
  const c = read("src/lib/development/server/commitment-actions.ts");
  assert.match(c, /assertInvestorKycCleared\(db, organizationId, parsed\.investorId\)/);
  assert.match(c, /assertInvestorKycCleared\(db, organizationId, cm\.investorId\)/);
  assert.match(read("src/lib/development/server/capital-call-actions.ts"), /listKycBlockedInvestors/);
  const core = read("src/lib/investor-kyc/core.ts");
  assert.match(core, /kycGateDecision\(inv\)/);
});

test("signing verifies the commitment belongs to the investor", () => {
  const core = read("src/lib/investor-kyc/core.ts");
  assert.match(core, /eq\(capitalCommitments\.investorId, investorId\)/);
  assert.match(core, /const decision = kycGateDecision\(inv\)/);
});
