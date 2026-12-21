import test from "node:test";
import assert from "node:assert/strict";
import {
  IDENTITY_UPLOAD_MAX_BYTES,
  allowedDocTypes,
  ageCutoff,
  canStaffReview,
  countryOptions,
  effectiveStatus,
  guestIdReadiness,
  guestPurgeCutoff,
  identityPathPrefix,
  isIssuedIdentityPath,
  maskDocumentNumber,
  redactIdNumbers,
  validateIdentityFile,
  validateIdentityMeta,
  validateRetentionInput,
  validateReviewInput,
} from "../src/lib/identity-docs/rules";

const ORG = "11111111-1111-1111-1111-111111111111";
const SUBJ = "22222222-2222-2222-2222-222222222222";
const UUID = "33333333-3333-3333-3333-333333333333";

test("file validation: mime + size + empty", () => {
  assert.equal(validateIdentityFile({ type: "image/jpeg", size: 1000 }), null);
  assert.equal(validateIdentityFile({ type: "application/pdf", size: IDENTITY_UPLOAD_MAX_BYTES }), null);
  assert.match(validateIdentityFile({ type: "image/gif", size: 10 }) ?? "", /Unsupported/);
  assert.match(validateIdentityFile({ type: "application/pdf", size: IDENTITY_UPLOAD_MAX_BYTES + 1 }) ?? "", /10 MB/);
  assert.match(validateIdentityFile({ type: "image/png", size: 0 }) ?? "", /empty/);
});

test("issued path must be exactly prefix + uuid.ext", () => {
  const pre = identityPathPrefix(ORG, "guest", SUBJ);
  assert.equal(pre, `org/${ORG}/identity/guest/${SUBJ}/`);
  assert.equal(isIssuedIdentityPath(`${pre}${UUID}.jpg`, ORG, "guest", SUBJ), true);
  assert.equal(isIssuedIdentityPath(`${pre}../${UUID}.jpg`, ORG, "guest", SUBJ), false);
  assert.equal(isIssuedIdentityPath(`${pre}evil.jpg`, ORG, "guest", SUBJ), false);
  assert.equal(isIssuedIdentityPath(`${pre}${UUID}.jpg`, ORG, "buyer", SUBJ), false);
  assert.equal(isIssuedIdentityPath(`${pre}${UUID}.jpg`, ORG, "guest", UUID), false);
  assert.equal(isIssuedIdentityPath(`${pre}a/${UUID}.jpg`, ORG, "guest", SUBJ), false);
});

test("doc types per subject / slot", () => {
  assert.deepEqual(allowedDocTypes("guest", 0), ["passport", "kitas", "ktp"]);
  assert.deepEqual(allowedDocTypes("buyer", 1), ["company_deed"]);
  assert.ok(allowedDocTypes("buyer", 0).includes("driver_licence"));
  assert.ok(!allowedDocTypes("guest", 0).includes("driver_licence"));
});

test("meta validation: country, expiry rules, masking", () => {
  const today = "2026-12-21";
  const ok = validateIdentityMeta(
    { docType: "passport", country: "au", expiryDate: "2030-01-31", documentNumber: "N1234567" },
    { subject: "guest", slot: 0, today },
  );
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.meta.country, "AU");
    assert.equal(ok.meta.numberMasked, "•••• 4567");
  }
  const bad = (m: object, subject: "guest" | "buyer" = "guest", slot = 0) =>
    validateIdentityMeta(m as never, { subject, slot, today });
  assert.equal(bad({ docType: "passport", country: "AU", expiryDate: "2026-12-20" }).ok, false); // expired
  assert.equal(bad({ docType: "passport", country: "AU", expiryDate: "2026-12-21" }).ok, true); // today ok
  assert.equal(bad({ docType: "passport", country: "AU", expiryDate: "2999-01-01" }).ok, false); // absurd
  assert.equal(bad({ docType: "passport", country: "AU", expiryDate: "2030-02-30" }).ok, false); // not a date
  assert.equal(bad({ docType: "passport", country: "", expiryDate: "2030-01-01" }).ok, false);
  assert.equal(bad({ docType: "passport", country: "AUS", expiryDate: "2030-01-01" }).ok, false);
  assert.equal(bad({ docType: "passport", country: "AU", expiryDate: "" }).ok, false); // passport needs expiry
  assert.equal(bad({ docType: "ktp", country: "ID", expiryDate: "" }, "buyer").ok, true); // KTP lifetime
  assert.equal(bad({ docType: "driver_licence", country: "AU", expiryDate: "2030-01-01" }).ok, false); // not for guests
  assert.equal(bad({ docType: "company_deed", country: "", expiryDate: "" }, "buyer", 1).ok, true);
  assert.equal(bad({ docType: "company_deed", country: "", expiryDate: "" }, "buyer", 0).ok, false);
  assert.equal(bad({ docType: "nope", country: "AU", expiryDate: "2030-01-01" }).ok, false);
});

test("number masking never leaks more than the last 4", () => {
  assert.equal(maskDocumentNumber("A 123-456 789"), "•••• 6789");
  assert.equal(maskDocumentNumber("ab"), "••••");
  assert.equal(maskDocumentNumber("   "), null);
  assert.equal(maskDocumentNumber(null), null);
  assert.ok(!maskDocumentNumber("SECRET1234567")!.includes("SECRET"));
  assert.equal(redactIdNumbers("passport N1234567 for John"), "passport [redacted] for John");
});

test("review input + status machine", () => {
  assert.deepEqual(validateReviewInput("verify", null), { ok: true, decision: "verify", reason: null });
  assert.equal(validateReviewInput("reject", "  ").ok, false);
  assert.equal(validateReviewInput("reject", "blurred").ok, true);
  assert.equal(validateReviewInput("approve", null).ok, false);
  assert.equal(canStaffReview("submitted"), true);
  for (const s of ["uploaded", "verified", "rejected", "expired", "purged"] as const) assert.equal(canStaffReview(s), false);
  assert.equal(effectiveStatus("verified", "2026-01-01", "2026-12-21"), "expired");
  assert.equal(effectiveStatus("verified", "2027-01-01", "2026-12-21"), "verified");
  assert.equal(effectiveStatus("verified", null, "2026-12-21"), "verified");
  assert.equal(effectiveStatus("rejected", "2026-01-01", "2026-12-21"), "rejected");
  assert.equal(effectiveStatus("purged", "2026-01-01", "2026-12-21"), "purged");
});

test("guest readiness: one ID per adult", () => {
  const t = "2026-12-21";
  const r0 = guestIdReadiness(2, [], t);
  assert.equal(r0.level, "none");
  assert.equal(r0.required, 2);
  const r1 = guestIdReadiness(2, [{ slot: 0, status: "submitted", expiryDate: "2030-01-01" }], t);
  assert.equal(r1.level, "partial");
  const r2 = guestIdReadiness(
    2,
    [
      { slot: 0, status: "verified", expiryDate: "2030-01-01" },
      { slot: 1, status: "submitted", expiryDate: "2030-01-01" },
    ],
    t,
  );
  assert.equal(r2.level, "uploaded");
  assert.equal(r2.verified, 1);
  const r3 = guestIdReadiness(
    2,
    [
      { slot: 0, status: "verified", expiryDate: "2030-01-01" },
      { slot: 1, status: "verified", expiryDate: "2030-01-01" },
    ],
    t,
  );
  assert.equal(r3.level, "verified");
  assert.match(r3.label, /verified \(2\/2\)/);
  // an expired verified doc and a rejected one block "verified"
  const r4 = guestIdReadiness(
    2,
    [
      { slot: 0, status: "verified", expiryDate: "2026-01-01" },
      { slot: 1, status: "rejected", expiryDate: "2030-01-01" },
    ],
    t,
  );
  assert.equal(r4.level, "partial");
  assert.equal(r4.expired, 1);
  assert.equal(r4.rejected, 1);
  // slots beyond the adult count and purged rows are ignored; null adults -> 1
  const r5 = guestIdReadiness(null, [{ slot: 3, status: "verified", expiryDate: null }, { slot: 0, status: "purged", expiryDate: null }], t);
  assert.equal(r5.required, 1);
  assert.equal(r5.level, "none");
});

test("retention input + cutoffs", () => {
  assert.deepEqual(validateRetentionInput({ guestDays: "30", buyerDays: "", investorDays: null }), {
    ok: true,
    policy: { guestDays: 30, buyerDays: null, investorDays: null },
  });
  assert.equal(validateRetentionInput({ guestDays: 0, buyerDays: "", investorDays: "" }).ok, false);
  assert.equal(validateRetentionInput({ guestDays: 30, buyerDays: "x", investorDays: "" }).ok, false);
  assert.equal(validateRetentionInput({ guestDays: 30, buyerDays: "", investorDays: 4000 }).ok, false);
  assert.equal(validateRetentionInput({ guestDays: 1.5, buyerDays: "", investorDays: "" }).ok, false);
  assert.equal(guestPurgeCutoff("2026-12-21", 30), "2026-11-21");
  assert.equal(guestPurgeCutoff("2026-03-01", 1), "2026-02-28");
  assert.equal(ageCutoff(new Date("2026-12-21T00:00:00Z"), 2).toISOString(), "2026-12-19T00:00:00.000Z");
});

test("country options are ISO-2, named, sorted", () => {
  const c = countryOptions();
  assert.ok(c.length > 150);
  assert.ok(c.find((x) => x.code === "ID" && /Indonesia/.test(x.name)));
  assert.ok(c.every((x) => /^[A-Z]{2}$/.test(x.code)));
  const names = c.map((x) => x.name);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
});
