import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PAYOUT_ACCOUNT_COOLING_OFF_HOURS, last4, maskAccount, validateBankAccountInput,
  usableFromAfterApproval, pickUsableAccount, pickCoolingOff, isSelfApproval, validateClassification,
} from "../src/lib/investor-bank/pure";

const good = { holderName: "Jane Doe", bankName: "BCA", accountNumber: "1234 5678-9012", swiftCode: "cenaidja", currency: "usd", country: "id" };
test("validate normalises + accepts", () => {
  const r = validateBankAccountInput(good);
  assert.ok(r.ok && r.value.accountNumber === "123456789012" && r.value.swiftCode === "CENAIDJA" && r.value.currency === "USD" && r.value.country === "ID");
});
test("validate rejects bad input", () => {
  assert.ok(!validateBankAccountInput({ ...good, accountNumber: "12" }).ok);
  assert.ok(!validateBankAccountInput({ ...good, swiftCode: "XX" }).ok);
  assert.ok(!validateBankAccountInput({ ...good, currency: "US" }).ok);
  assert.ok(!validateBankAccountInput({ ...good, country: "IDN" }).ok);
  assert.ok(!validateBankAccountInput({ ...good, holderName: "" }).ok);
});
test("mask shows last 4 only", () => {
  assert.equal(last4("1234 5678 9012"), "9012");
  assert.equal(maskAccount("9012"), "•••• 9012");
  assert.ok(!maskAccount("123456789012").includes("12345"));
});
test("cooling-off 24h and picking", () => {
  assert.equal(PAYOUT_ACCOUNT_COOLING_OFF_HOURS, 24);
  const t0 = new Date("2026-12-01T00:00:00Z");
  const uf = usableFromAfterApproval(t0);
  assert.equal(uf.getTime() - t0.getTime(), 24 * 3600_000);
  const old = { id: "old", status: "approved", usableFrom: new Date("2026-11-01T00:00:00Z"), decidedAt: new Date("2026-10-31T00:00:00Z") };
  const fresh = { id: "new", status: "approved", usableFrom: uf, decidedAt: t0 };
  const pend = { id: "p", status: "pending", usableFrom: null, decidedAt: null };
  const during = new Date("2026-12-01T12:00:00Z");
  assert.equal(pickUsableAccount([old, fresh, pend], during)?.id, "old");
  assert.equal(pickCoolingOff([old, fresh, pend], during)?.id, "new");
  const after = new Date("2026-12-02T00:00:01Z");
  assert.equal(pickUsableAccount([old, fresh, pend], after)?.id, "new");
  assert.equal(pickUsableAccount([pend], after), null);
});
test("self approval", () => {
  assert.ok(isSelfApproval("a", "a"));
  assert.ok(!isSelfApproval("a", "b"));
  assert.ok(!isSelfApproval(null, "b"));
});
test("classification validation", () => {
  const base = { investorKind: "company", residencyStatus: "resident", taxResidencyCountry: "id", accreditation: "none", isPep: false };
  const ok = validateClassification(base);
  assert.ok(ok.ok && ok.value.taxResidencyCountry === "ID");
  assert.ok(!validateClassification({ ...base, accreditation: "accredited" }).ok);
  assert.ok(validateClassification({ ...base, accreditation: "accredited", accreditationEvidence: "Net worth letter 2026" }).ok);
  assert.ok(!validateClassification({ ...base, isPep: true }).ok);
  assert.ok(!validateClassification({ ...base, investorKind: "trust" }).ok);
  assert.ok(!validateClassification({ ...base, taxResidencyCountry: "IDN" }).ok);
});
