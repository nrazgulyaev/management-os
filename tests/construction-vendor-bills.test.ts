/**
 * Phase 4 #4 — vendor bills: three-way match (PO ↔ receipt ↔ bill),
 * transactional payment through a bank account, PO / commitment sync,
 * AP aging in USD, and the RPC gates added on the way.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  evaluateBillMatch,
  paymentNeedsOverride,
  receivedValueOf,
} from "../src/lib/development/server/invoices/vendor-bill-pure";

const read = (p: string) => readFileSync(p, "utf8");
const B = (n: number) => BigInt(n);

test("match: matched / billed ahead of delivery / over the PO", () => {
  const base = { poTotal: B(1000), receivedValue: B(500), billedOther: B(0) };
  assert.equal(evaluateBillMatch({ ...base, billSubtotal: B(500) }).status, "matched");
  const ahead = evaluateBillMatch({ ...base, billSubtotal: B(800) });
  assert.equal(ahead.status, "awaiting_receipt");
  assert.equal(ahead.aheadOfReceiptBy, B(300));
  const over = evaluateBillMatch({ ...base, billedOther: B(900), billSubtotal: B(200) });
  assert.equal(over.status, "over_po");
  assert.equal(over.overPoBy, B(100));
  assert.equal(paymentNeedsOverride("matched"), false);
  assert.equal(paymentNeedsOverride("awaiting_receipt"), true);
  assert.equal(paymentNeedsOverride("over_po"), true);
});

test("received value from delivered quantities; 'confirm receipt' without quantities = full PO", () => {
  const lines = [
    { quantityDelivered: "5", unitPriceOriginalMinor: B(160) },
    { quantityDelivered: null, unitPriceOriginalMinor: B(999) },
  ];
  assert.equal(receivedValueOf(lines, { status: "partially_delivered", totalOriginalMinor: B(5000) }), B(800));
  assert.equal(
    receivedValueOf([{ quantityDelivered: 0, unitPriceOriginalMinor: B(1) }], { status: "fully_delivered", totalOriginalMinor: B(5000) }),
    B(5000),
  );
  assert.equal(receivedValueOf([], { status: "ordered", totalOriginalMinor: B(5000) }), B(0));
});

test("payment is one transaction: lock, bank movement, invoice, PO, commitment", () => {
  const src = read("src/lib/development/server/invoices/vendor-bills.ts");
  const fn = src.slice(src.indexOf("export async function payInvoiceInTx"));
  assert.match(fn, /\.for\("update"\)/);
  assert.match(fn, /recordTransactionInTx\(tx, organizationId/);
  assert.match(fn, /relatedCommitmentId,/);
  assert.match(fn, /update\(materialPurchaseOrders\)/);
  assert.match(fn, /paymentNeedsOverride\(match\.status\)/);
  const actions = read("src/lib/development/server/invoices/invoice-actions.ts");
  assert.match(actions, /db\.transaction\(\(tx\) =>\s+payInvoiceInTx\(/);
  assert.match(actions, /bankAccountId: z\.string\(\)\.uuid\(\)/);
});

test("bill creation: refs org-checked, PO vendor/currency/project enforced, over-PO needs reason", () => {
  const src = read("src/lib/development/server/invoices/invoice-actions.ts");
  const fn = src.slice(src.indexOf("export async function createInvoice"), src.indexOf("const recordPaymentSchema"));
  assert.match(fn, /assertRefsInOrg\(db, organizationId, \{/);
  assert.match(fn, /Vendor does not match PO/);
  assert.match(fn, /Bill currency must match PO/);
  assert.match(fn, /Give a reason to save it anyway/);
  assert.match(fn, /dev_invoice\.create/);
});

test("PO direct 'Pay' is blocked once a bill exists (no double payment)", () => {
  const src = read("src/lib/development/server/po-money-actions.ts");
  assert.match(src, /poHasLiveBill\(db, organizationId, po\.id\)/);
});

test("transaction RPCs are internal-only; core is tx-capable and server-only", () => {
  const actions = read("src/lib/development/server/transaction-actions.ts");
  for (const fn of [
    "recordTransaction",
    "reconcileTransaction",
    "splitTransactionAllocation",
    "linkTransactionToCommitmentLedger",
    "deleteTransaction",
  ]) {
    const body = actions.slice(actions.indexOf(`export async function ${fn}(`));
    assert.match(body.slice(0, 400), /await requireInternalUser\(\)/, fn);
  }
  const core = read("src/lib/development/server/transaction-core.ts");
  assert.match(core, /^import "server-only";/);
  assert.match(core, /export async function recordTransactionInTx\(\s+tx: Tx,/);
});

test("AP/AR aging totals are USD-equivalent, not a sum of mixed currencies", () => {
  const src = read("src/lib/development/server/general-ledger/aging.ts");
  assert.match(src, /outstandingUsdMinor: usd/);
  assert.match(src, /unconvertedCurrencies/);
  const view = read("src/app/(development-app)/development-os/finance/accounting/_aging-view.tsx");
  assert.match(view, /bucketTotals\[r\.bucket\] \+= usd/);
});

test("invoice form uses pickers, not raw UUID inputs", () => {
  const src = read("src/components/development/finance/invoice-create-form.tsx");
  assert.doesNotMatch(src, /Vendor ID \(UUID\)|Project ID \(UUID\)/);
  assert.match(src, /Purchase order \(optional\)/);
});
