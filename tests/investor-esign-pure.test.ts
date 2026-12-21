import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ESIGN_CONSENT_TEXT,
  ESIGN_INVESTOR_CONSENT_TEXT,
  buildInvestorCommitmentSnapshot,
  consentTextFor,
  hashSnapshot,
  isInvestorSnapshot,
} from "../src/lib/esign/envelope-pure";

const facts = {
  commitmentId: "11111111-1111-1111-1111-111111111111",
  commitmentCode: "CM-001",
  investorId: "22222222-2222-2222-2222-222222222222",
  investorCode: "LP-001",
  investorLegalName: "Jane Investor",
  projectId: "33333333-3333-3333-3333-333333333333",
  projectName: "Villa Fund",
  committedAmountMinor: 10_000_000n,
  committedCurrency: "USD",
  committedAmountUsdMinor: 10_000_000n,
  fxRateAtCommitment: "1.00000000",
  profitSharePercent: "10.0000",
  capitalReturnPriority: 1,
  isLandownerJv: false,
};

test("snapshot is all strings/primitives with a kind discriminator", () => {
  const s = buildInvestorCommitmentSnapshot(facts);
  assert.equal(s.kind, "investor_commitment");
  assert.equal(s.committedAmountMinor, "10000000");
  assert.ok(isInvestorSnapshot(s));
  assert.ok(!isInvestorSnapshot({ parts: [] }));
  assert.ok(!isInvestorSnapshot(null));
});

test("hash is stable (key order independent) and changes with any term", () => {
  const h = hashSnapshot(buildInvestorCommitmentSnapshot(facts));
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, hashSnapshot(buildInvestorCommitmentSnapshot({ ...facts })));
  assert.notEqual(h, hashSnapshot(buildInvestorCommitmentSnapshot({ ...facts, profitSharePercent: "12.0000" })));
  assert.notEqual(h, hashSnapshot(buildInvestorCommitmentSnapshot({ ...facts, committedAmountMinor: 10_000_001n })));
  assert.notEqual(h, hashSnapshot(buildInvestorCommitmentSnapshot({ ...facts, investorLegalName: "Someone Else" })));
  assert.notEqual(h, hashSnapshot(buildInvestorCommitmentSnapshot({ ...facts, projectName: null, projectId: null })));
});

test("consent wording is subject specific and honest (not PSrE-certified)", () => {
  assert.equal(consentTextFor("investor_commitment"), ESIGN_INVESTOR_CONSENT_TEXT);
  assert.equal(consentTextFor("contract_group"), ESIGN_CONSENT_TEXT);
  assert.equal(consentTextFor("anything-else"), ESIGN_CONSENT_TEXT);
  assert.match(ESIGN_INVESTOR_CONSENT_TEXT, /not a certified \(PSrE\) digital signature/);
  assert.match(ESIGN_INVESTOR_CONSENT_TEXT, /one-time code/);
});
