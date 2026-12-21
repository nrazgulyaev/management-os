import test from "node:test";
import assert from "node:assert/strict";
import {
  availabilityQuerySchema, quoteQuerySchema, inquiryBodySchema, idempotencyKeySchema, villasQuerySchema,
  requestFingerprint, deriveInquiryStatus, unavailableRanges, parseIsoDateStrict, daysBetween, errorBody,
  MAX_AVAILABILITY_DAYS, MAX_STAY_NIGHTS,
} from "../src/lib/partner-api/pure";
import { scopeAllowed } from "../src/lib/development/server/api/api-key-helpers";

const TODAY = "2027-01-10";
const V = "11111111-1111-4111-8111-111111111111";

test("strict date parsing rejects impossible dates", () => {
  assert.ok(parseIsoDateStrict("2027-02-28"));
  assert.equal(parseIsoDateStrict("2027-02-30"), null);
  assert.equal(parseIsoDateStrict("27-02-01"), null);
  assert.equal(daysBetween("2027-01-01", "2027-01-31"), 30);
});

test("availability: range cap, ordering, past dates, horizon", () => {
  const s = availabilityQuerySchema(TODAY);
  assert.ok(s.safeParse({ villa_id: V, from: "2027-01-10", to: "2027-01-12" }).success);
  assert.ok(s.safeParse({ villa_id: V, from: "2027-01-10", to: "2028-01-10" }).success); // exactly 365
  assert.equal(daysBetween("2027-01-10", "2028-01-10"), MAX_AVAILABILITY_DAYS);
  assert.ok(!s.safeParse({ villa_id: V, from: "2027-01-10", to: "2028-01-11" }).success);
  assert.ok(!s.safeParse({ villa_id: V, from: "2027-01-12", to: "2027-01-12" }).success);
  assert.ok(!s.safeParse({ villa_id: V, from: "2027-01-09", to: "2027-01-12" }).success);
  assert.ok(!s.safeParse({ villa_id: V, from: "2031-01-01", to: "2031-01-05" }).success);
  assert.ok(!s.safeParse({ villa_id: "nope", from: "2027-01-10", to: "2027-01-12" }).success);
});

test("quote: nights cap and guests coercion/limits", () => {
  const s = quoteQuerySchema(TODAY);
  const ok = s.safeParse({ villa_id: V, check_in: "2027-02-01", check_out: "2027-02-05", guests: "2" });
  assert.ok(ok.success && ok.data.guests === 2);
  assert.ok(!s.safeParse({ villa_id: V, check_in: "2027-02-01", check_out: "2027-02-05", guests: "0" }).success);
  assert.ok(!s.safeParse({ villa_id: V, check_in: "2027-02-01", check_out: "2027-02-05", guests: "41" }).success);
  assert.ok(s.safeParse({ villa_id: V, check_in: "2027-02-01", check_out: "2027-05-02", guests: 2 }).success === (daysBetween("2027-02-01", "2027-05-02") <= MAX_STAY_NIGHTS));
  assert.ok(!s.safeParse({ villa_id: V, check_in: "2027-02-01", check_out: "2027-06-01", guests: 2 }).success);
});

test("inquiry body: strict, guest email required, extra keys rejected", () => {
  const s = inquiryBodySchema(TODAY);
  const base = { villa_id: V, check_in: "2027-02-01", check_out: "2027-02-05", guests: 2, guest: { first_name: "Ana", email: "ana@example.com" } };
  assert.ok(s.safeParse(base).success);
  assert.ok(!s.safeParse({ ...base, guest: { first_name: "Ana", email: "bad" } }).success);
  assert.ok(!s.safeParse({ ...base, organization_id: V }).success);
  assert.ok(!s.safeParse({ ...base, guests: "2" }).success);
  assert.ok(!s.safeParse({ ...base, guest: { first_name: "Ana", email: "a@b.co", is_admin: true } }).success);
});

test("idempotency key format + fingerprint stable under key order", () => {
  assert.ok(idempotencyKeySchema.safeParse("abcd1234").success);
  assert.ok(!idempotencyKeySchema.safeParse("short").success);
  assert.ok(!idempotencyKeySchema.safeParse("has space in it").success);
  assert.equal(requestFingerprint({ a: 1, b: { c: 2, d: 3 } }), requestFingerprint({ b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(requestFingerprint({ a: 1 }), requestFingerprint({ a: 2 }));
});

test("villas paging defaults and caps", () => {
  assert.deepEqual(villasQuerySchema.parse({}), { limit: 100, offset: 0 });
  assert.ok(!villasQuerySchema.safeParse({ limit: "500" }).success);
});

test("inquiry status mapping", () => {
  const future = new Date(Date.now() + 60_000), past = new Date(Date.now() - 60_000);
  assert.equal(deriveInquiryStatus({ holdStatus: "active", holdExpiresAt: future, requestStatus: "submitted" }), "pending");
  assert.equal(deriveInquiryStatus({ holdStatus: "active", holdExpiresAt: past, requestStatus: "submitted" }), "expired");
  assert.equal(deriveInquiryStatus({ holdStatus: "expired", holdExpiresAt: past, requestStatus: "expired" }), "expired");
  assert.equal(deriveInquiryStatus({ holdStatus: "active", holdExpiresAt: future, requestStatus: "approved" }), "approved");
  assert.equal(deriveInquiryStatus({ holdStatus: "converted", holdExpiresAt: future, requestStatus: "converted" }), "converted");
  assert.equal(deriveInquiryStatus({ holdStatus: "rejected", holdExpiresAt: future, requestStatus: "rejected" }), "declined");
  assert.equal(deriveInquiryStatus({ holdStatus: "cancelled", holdExpiresAt: future, requestStatus: "cancelled" }), "cancelled");
});

test("unavailable ranges collapse consecutive nights (half-open)", () => {
  const n = (d: string, a: boolean) => ({ date: d, available: a });
  assert.deepEqual(
    unavailableRanges([n("2027-03-01", true), n("2027-03-02", false), n("2027-03-03", false), n("2027-03-04", true), n("2027-03-05", false)]),
    [{ from: "2027-03-02", to: "2027-03-04" }, { from: "2027-03-05", to: "2027-03-06" }],
  );
  assert.deepEqual(unavailableRanges([]), []);
});

test("partner scopes are never granted by * or by read<-write equivalence", () => {
  assert.equal(scopeAllowed("partner:read", ["*"]), false);
  assert.equal(scopeAllowed("partner:inquiry", ["*"]), false);
  assert.equal(scopeAllowed("partner:read", ["mcp:read"]), false);
  assert.equal(scopeAllowed("partner:read", ["partner:read"]), true);
  assert.equal(scopeAllowed("partner:inquiry", ["partner:read"]), false);
  assert.equal(scopeAllowed("leads:read", ["*"]), true); // unchanged behaviour
  assert.equal(scopeAllowed("leads:read", ["leads:write"]), true);
});

test("error envelope shape", () => {
  const b = errorBody("not_available", "x", "rid", { reason: "r" });
  assert.deepEqual(b, { error: { code: "not_available", message: "x", details: { reason: "r" } }, request_id: "rid" });
});
