import assert from "node:assert/strict";
import test from "node:test";
import { chargeInRupiah, dueNow, providerCanRefund, rateToScaled, refundCharge, stayPaymentState } from "../src/features/direct-booking/stay-payment-pure";

test("due now: full, deposit rounded up, never above the total", () => {
  assert.equal(dueNow(1001n, { chargeMode: "full", depositPercent: 30 }), 1001n);
  assert.equal(dueNow(1001n, { chargeMode: "deposit", depositPercent: 30 }), 301n);
  assert.equal(dueNow(1n, { chargeMode: "deposit", depositPercent: 1 }), 1n);
  assert.equal(dueNow(500n, { chargeMode: "deposit", depositPercent: 100 }), 500n);
});

test("rupiah: whole, rounded up, no rate = no charge", () => {
  assert.deepEqual(chargeInRupiah(450000099n, "IDR", null), { amountMinor: 450000100n, fxRate: null });
  assert.deepEqual(chargeInRupiah(10000n, "USD", "16251.5"), { amountMinor: 162515000n, fxRate: "16251.5" });
  assert.equal(chargeInRupiah(10000n, "USD", null), null);
  assert.equal(chargeInRupiah(10000n, "EUR", "16251.5"), null);
  assert.equal(rateToScaled("0"), null);
  assert.equal(rateToScaled("1e5"), null);
});

test("refunds in parts add up to the charge exactly", () => {
  const paid = 60099n, charged = 976_699_000n;
  let refundedMinor = 0n, refundedChargeMinor = 0n;
  for (const amountMinor of [20033n, 20033n, 20033n]) {
    const c = refundCharge({ paidMinor: paid, chargedMinor: charged, refundedMinor, refundedChargeMinor, amountMinor });
    refundedMinor += amountMinor;
    refundedChargeMinor += c;
  }
  assert.equal(refundedChargeMinor, charged);
});

test("the provider returns cards, QRIS and wallets in their time; transfers and shops never", () => {
  const now = new Date("2027-01-31T00:00:00Z");
  const ago = (d: number) => new Date(now.getTime() - d * 86_400_000);
  assert.equal(providerCanRefund("CREDIT_CARD", null, ago(300), now), true);
  assert.equal(providerCanRefund("QR_CODE", "QRIS", ago(6), now), true);
  assert.equal(providerCanRefund("QR_CODE", "QRIS", ago(8), now), false);
  assert.equal(providerCanRefund("EWALLET", "DANA", ago(31), now), false);
  assert.equal(providerCanRefund("BANK_TRANSFER", "BCA", ago(1), now), false);
  assert.equal(providerCanRefund("RETAIL_OUTLET", "ALFAMART", ago(1), now), false);
  assert.equal(providerCanRefund(null, null, ago(1), now), false);
});

test("paid without a booking is never shown as confirmed", () => {
  const hold = { status: "active", expiresAt: new Date(Date.now() + 1000) };
  const base = { online: true, hold, request: { status: "submitted" }, bookingStatus: null, invoiceOpen: false };
  assert.equal(stayPaymentState({ ...base, deposit: { status: "paid", attention: null } }), "paid_needs_person");
  assert.equal(stayPaymentState({ ...base, deposit: { status: "paid", attention: null }, bookingStatus: "confirmed" }), "confirmed");
  assert.equal(stayPaymentState({ ...base, deposit: { status: "requires_action", attention: null }, invoiceOpen: true }), "waiting");
  assert.equal(stayPaymentState({ ...base, deposit: null, request: null }), "details_needed");
});
