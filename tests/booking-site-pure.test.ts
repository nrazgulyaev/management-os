import { test } from "node:test";
import assert from "node:assert/strict";
import { couponDiscount, formatMoney, offerEndsAt, parseAmount, priceParts, slugProblem, stayProblem, SITE_LANGS, widgetCode, widgetConfig, type CouponRules } from "@/features/booking-site/pure";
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

test("widget code: only checked values reach the tag", () => {
  const villaId = "00000000-0000-4000-8000-000000001001";
  assert.equal(
    widgetCode("https://os.arconique.com", "sea-stays", { view: "bar", villaId: null, lang: null, color: null }),
    '<div data-arconique-booking="sea-stays"></div>\n<script async src="https://os.arconique.com/book/widget.js"></script>',
  );
  assert.match(widgetCode("https://x", "sea-stays", { view: "button", villaId, lang: "ru", color: "#112233" }), /data-view="button" data-villa="0{8}-0{4}-4000-8000-0{8}1001" data-lang="ru" data-color="#112233"/);
  const bad = widgetCode("https://x", '"><script>', { view: "bar", villaId: '"><b>', lang: null, color: "red;}" });
  assert.equal(bad.split("\n")[0], '<div data-arconique-booking=""></div>');
});

test("widget settings: no private data, and the same limits as the site", () => {
  const site = { slug: "sea", title: "Sea", defaultLanguage: "xx", contactEmail: "a@b.c", villaIds: ["v"] };
  const c = widgetConfig(site, null, "2027-01-01");
  assert.deepEqual(Object.keys(c).sort(), ["color", "language", "lastDay", "maxNights", "slug", "title", "today"]);
  assert.equal(c.language, "en");
  assert.equal(stayProblem(c.lastDay, new Date(Date.parse(c.lastDay) + 86_400_000).toISOString().slice(0, 10), c.today), null);
});
