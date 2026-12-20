import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ESIGN_OTP_MAX_ATTEMPTS,
  ESIGN_OTP_TTL_MINUTES,
  canSendOtp,
  canSign,
  checkOtp,
  effectiveStatus,
  generateOtp,
  generateSalt,
  generateToken,
  hashOtp,
  hashSnapshot,
  hashToken,
  isPlausibleEmail,
  maskEmail,
  otpExpiry,
  tokenExpiry,
  type ContractSnapshot,
} from "../src/lib/esign/envelope-pure";

const snap = (): ContractSnapshot => ({
  version: 1,
  contractGroupId: "g1",
  groupType: "off_plan_three_part",
  projectName: "P",
  unitCode: "V1",
  buyerName: "Jane",
  contractDate: "2026-01-01",
  totalUsdMinor: "100000",
  totalIdrMinor: "1600000000",
  fxRate: "16000",
  parts: [
    { sequence: 1, componentType: "land", componentName: "Land", amountUsdMinor: "50000", amountIdrMinor: "1", taxRate: "0", taxBearer: "buyer", taxAmountUsdMinor: "0" },
  ],
});

test("snapshot hash is deterministic, key-order independent and sensitive to any change", () => {
  const a = snap();
  assert.equal(hashSnapshot(a), hashSnapshot(snap()));
  const reordered = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(a).reverse()))) as ContractSnapshot;
  assert.equal(hashSnapshot(reordered), hashSnapshot(a));
  assert.match(hashSnapshot(a), /^[0-9a-f]{64}$/);
  const b = snap();
  b.totalUsdMinor = "100001";
  assert.notEqual(hashSnapshot(b), hashSnapshot(a));
  const c = snap();
  c.parts[0].componentName = "Land ";
  assert.notEqual(hashSnapshot(c), hashSnapshot(a));
  const d = snap();
  d.parts.push({ ...d.parts[0], sequence: 2 });
  assert.notEqual(hashSnapshot(d), hashSnapshot(a));
});

test("tokens are random, long, and hashed deterministically", () => {
  const a = generateToken();
  const b = generateToken();
  assert.notEqual(a, b);
  assert.ok(a.length >= 40);
  assert.equal(hashToken(a), hashToken(a));
  assert.notEqual(hashToken(a), hashToken(b));
  assert.ok(!hashToken(a).includes(a));
});

test("OTP is 6 digits and hashed bound to salt + envelope", () => {
  for (let i = 0; i < 200; i++) assert.match(generateOtp(), /^\d{6}$/);
  const salt = generateSalt();
  assert.notEqual(hashOtp("123456", salt, "e1"), hashOtp("123456", salt, "e2"));
  assert.notEqual(hashOtp("123456", salt, "e1"), hashOtp("123457", salt, "e1"));
  assert.notEqual(hashOtp("123456", salt, "e1"), hashOtp("123456", generateSalt(), "e1"));
});

function state(code: string, minsFromNow: number, attempts = 0) {
  const salt = generateSalt();
  const now = new Date("2026-06-01T10:00:00Z");
  return {
    now,
    s: {
      otpHash: hashOtp(code, salt, "env"),
      otpSalt: salt,
      otpExpiresAt: new Date(now.getTime() + minsFromNow * 60_000),
      otpAttempts: attempts,
    },
  };
}

test("checkOtp: ok, wrong, expired, locked, no code", () => {
  const { s, now } = state("123456", 10);
  assert.equal(checkOtp(s, "123456", "env", now).result, "ok");
  assert.equal(checkOtp(s, " 123 456 ", "env", now).result, "ok");
  const wrong = checkOtp(s, "000000", "env", now);
  assert.deepEqual(wrong, { result: "wrong", attemptsLeft: ESIGN_OTP_MAX_ATTEMPTS - 1 });
  assert.equal(checkOtp(s, "12345", "env", now).result, "wrong");
  assert.equal(checkOtp(s, "123456", "other-env", now).result, "wrong");
  const exp = state("123456", -1);
  assert.equal(checkOtp(exp.s, "123456", "env", exp.now).result, "expired");
  const locked = state("123456", 10, ESIGN_OTP_MAX_ATTEMPTS);
  assert.equal(checkOtp(locked.s, "123456", "env", locked.now).result, "locked");
  assert.equal(checkOtp({ otpHash: null, otpSalt: null, otpExpiresAt: null, otpAttempts: 0 }, "123456", "env", now).result, "no_code");
  const last = state("123456", 10, ESIGN_OTP_MAX_ATTEMPTS - 1);
  assert.deepEqual(checkOtp(last.s, "999999", "env", last.now), { result: "wrong", attemptsLeft: 0 });
});

test("canSendOtp: cooldown and send limit", () => {
  const now = new Date("2026-06-01T10:00:00Z");
  assert.deepEqual(canSendOtp(0, null, now), { ok: true });
  const r = canSendOtp(1, new Date(now.getTime() - 10_000), now);
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.reason === "cooldown" && (r.retryInSeconds ?? 0) > 0);
  assert.deepEqual(canSendOtp(1, new Date(now.getTime() - 61_000), now), { ok: true });
  const lim = canSendOtp(4, null, now);
  assert.ok(!lim.ok && lim.reason === "limit");
});

test("state: expiry, terminal states, sign gate", () => {
  const now = new Date("2026-06-01T10:00:00Z");
  const exp = tokenExpiry(now);
  assert.equal(exp.getTime() - now.getTime(), 7 * 86_400_000);
  assert.equal(otpExpiry(now).getTime() - now.getTime(), ESIGN_OTP_TTL_MINUTES * 60_000);
  assert.equal(effectiveStatus({ status: "sent", tokenExpiresAt: exp }, now), "sent");
  assert.equal(effectiveStatus({ status: "sent", tokenExpiresAt: exp }, new Date(exp.getTime() + 1)), "expired");
  assert.equal(effectiveStatus({ status: "signed", tokenExpiresAt: exp }, new Date(exp.getTime() + 1)), "signed");

  const verified = { status: "otp_verified", tokenExpiresAt: exp, otpVerifiedAt: now };
  assert.deepEqual(canSign(verified, now), { ok: true });
  assert.deepEqual(canSign({ ...verified, status: "viewed" }, now), { ok: false, reason: "not_verified" });
  assert.deepEqual(canSign({ ...verified, status: "signed" }, now), { ok: false, reason: "terminal" });
  assert.deepEqual(canSign({ ...verified, status: "superseded" }, now), { ok: false, reason: "terminal" });
  assert.deepEqual(canSign(verified, new Date(exp.getTime() + 1)), { ok: false, reason: "expired" });
  assert.deepEqual(canSign(verified, new Date(now.getTime() + 31 * 60_000)), { ok: false, reason: "verification_stale" });
});

test("email helpers", () => {
  assert.ok(isPlausibleEmail("a@b.co"));
  assert.ok(!isPlausibleEmail("a b@c.d"));
  assert.ok(!isPlausibleEmail("nope"));
  assert.equal(maskEmail("jane@example.com"), "j***@example.com");
});

test("maskPhone keeps only the country prefix and last 4 digits", async () => {
  const { maskPhone } = await import("../src/lib/esign/envelope-pure");
  assert.equal(maskPhone("+6281234567890"), "+62•••••7890");
  assert.equal(maskPhone("whatsapp:+62 812-3456-7890"), "+62•••••7890");
  assert.equal(maskPhone("123"), "***");
});
