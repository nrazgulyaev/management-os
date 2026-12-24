import { test } from "node:test";
import assert from "node:assert/strict";
import { couponDiscount, formatMoney, offerEndsAt, parseAmount, priceParts, slugProblem, stayProblem, SITE_LANGS, type CouponRules } from "@/features/booking-site/pure";
import { siteText } from "@/features/booking-site/i18n";

const rules: CouponRules = { active: true, kind: "percent", percent: 10, amountMinor: null, currency: null, validFrom: null, validUntil: null, stayFrom: null, stayTo: null, minNights: 1, villaIds: [], maxUses: null };
const stay = { today: "2027-01-10", checkIn: "2027-02-01", checkOut: "2027-02-04", villaId: "v1", currency: "IDR", totalMinor: 1_000_001n, uses: 0 };
const problem = (c: Partial<CouponRules>, s: Partial<typeof stay> = {}) => {
  const r = couponDiscount({ ...rules, ...c }, { ...stay, ...s });
  return "problem" in r ? r.problem : null;
};

test("coupon discount is exact and never takes the whole price", () => {
  assert.deepEqual(couponDiscount(rules, stay), { discountMinor: 100_000n });
  assert.equal(problem({ kind: "fixed", amountMinor: 1_000_001n, currency: "IDR" }), "too_large");
  assert.equal(problem({ kind: "fixed", amountMinor: 5n, currency: "USD" }), "currency");
  assert.equal(problem({ percent: 1 }, { totalMinor: 50n }), "too_large");
});

test("coupon conditions", () => {
  assert.equal(problem({ active: false }), "unknown");
  assert.equal(problem({ validUntil: "2027-01-09" }), "not_valid_now");
  assert.equal(problem({ validFrom: "2027-01-11" }), "not_valid_now");
  assert.equal(problem({ stayTo: "2027-02-02" }), "stay_dates");
  assert.equal(problem({ stayTo: "2027-02-03" }), null, "the last night is the day before departure");
  assert.equal(problem({ minNights: 4 }), "min_nights");
  assert.equal(problem({ villaIds: ["v2"] }), "villa");
  assert.equal(problem({ maxUses: 2 }, { uses: 2 }), "used_up");
});

test("stay dates, amounts, addresses, offer end", () => {
  assert.equal(stayProblem("2027-02-01", "2027-02-01", "2027-01-01"), "order");
  assert.equal(stayProblem("2027-02-30", "2027-03-02", "2027-01-01"), "order");
  assert.equal(stayProblem("2026-12-31", "2027-01-02", "2027-01-01"), "past");
  assert.equal(stayProblem("2027-02-01", "2027-05-01", "2027-01-01"), "too_long");
  assert.equal(stayProblem("2029-02-01", "2029-02-03", "2027-01-01"), "too_far");
  assert.equal(parseAmount("1,500,000.5"), 150_000_050n);
  for (const bad of ["0", "-1", "1.234", "abc", ""]) assert.equal(parseAmount(bad), null, bad);
  assert.ok(slugProblem("hold"));
  assert.ok(slugProblem("-ab"));
  assert.equal(slugProblem("sea-villas"), null);
  assert.equal(offerEndsAt("2027-03-05").toISOString(), "2027-03-05T16:00:00.000Z");
  assert.equal(formatMoney(150_000_000n, "IDR"), "IDR 1,500,000");
  assert.equal(formatMoney(12_050n, "USD"), "USD 120.50");
  assert.deepEqual(priceParts({ discountMinor: "100", couponCode: "TEN" }, 900n), { listMinor: 1000n, discountMinor: 100n, couponCode: "TEN", offer: false });
});

test("the three dictionaries have the same entries", () => {
  const shape = (v: unknown): unknown =>
    v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort().map(([k, x]) => [k, shape(x)])) : typeof v;
  const en = shape(siteText("en"));
  for (const lang of SITE_LANGS) assert.deepEqual(shape(siteText(lang)), en, lang);
});
