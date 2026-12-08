/**
 * Phase 4 #4 — construction money: award confirmation, PO FX fix, PO budget
 * encumbrance, payment → actual against the commitment, cancel releases,
 * budget-vs-actual no longer double-counts partially-paid commitments.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  availableUsdMinor,
  awardImpact,
  guessBudgetCategory,
  poMoneyFromQuotation,
  toUsdMinor,
} from "../src/lib/development/server/procurement/po-money-pure";

const read = (p: string) => readFileSync(p, "utf8");
const B = (n: number) => BigInt(n);

test("IDR quote converts at the snapshot rate, never stored as USD at fx 1", () => {
  // IDR 8,800,000.00 at 16,000 IDR/USD = USD 550.00
  assert.equal(toUsdMinor(B(880000000), "IDR", 16000), B(55000));
  assert.equal(toUsdMinor(B(12345), "USD", 999), B(12345));
  // USDT has 6 decimals
  assert.equal(toUsdMinor(B(5_000_000), "USDT", 1), B(500));
  assert.throws(() => toUsdMinor(B(1), "IDR", 0));
});

test("PO line unit price = total / quantity (old code put the whole total per unit)", () => {
  const m = poMoneyFromQuotation({ totalMinor: B(880000000), currency: "IDR", quantity: "14", fx: 16000 });
  assert.equal(m.totalUsdMinor, B(55000));
  assert.equal(m.unitPriceOriginalMinor, B(62857143));
  assert.equal(m.fx, "16000.00000000");
  // generated line total ≈ header (within rounding)
  const lineTotal = m.unitPriceOriginalMinor * B(14);
  assert.ok(lineTotal - m.totalOriginalMinor < B(14));
  assert.throws(() => poMoneyFromQuotation({ totalMinor: B(1), currency: "USD", quantity: "0", fx: 1 }));
});

test("available = budget − remaining commitments − actual; award impact flags overrun", () => {
  const p = { budgetedUsdMinor: B(100000), committedRemainingUsdMinor: B(35000), actualUsdMinor: B(20000) };
  assert.equal(availableUsdMinor(p), B(45000));
  assert.deepEqual(awardImpact(p, B(60000)), {
    availableBefore: B(45000),
    availableAfter: B(-15000),
    overBudget: true,
    unbudgeted: false,
  });
  const none = awardImpact({ budgetedUsdMinor: B(0), committedRemainingUsdMinor: B(0), actualUsdMinor: B(0) }, B(1));
  assert.equal(none.unbudgeted, true);
  assert.equal(none.overBudget, true);
});

test("budget category guess: exact or single partial match only", () => {
  const cats = [
    { id: "1", code: "MAT", name: "Materials" },
    { id: "2", code: "STR", name: "Structure steel" },
    { id: "3", code: "STL", name: "Steel finishing" },
  ];
  assert.equal(guessBudgetCategory("materials", cats), "1");
  assert.equal(guessBudgetCategory("MAT", cats), "1");
  assert.equal(guessBudgetCategory("steel", cats), ""); // ambiguous
  assert.equal(guessBudgetCategory("", cats), "");
});

test("selectQuotation: real FX, unit = total/qty, encumbers, no fx 1.0 literal", () => {
  const src = read("src/lib/development/server/procurement/procurement-actions.ts");
  const fn = src.slice(src.indexOf("export async function selectQuotation"));
  const body = fn.slice(0, fn.indexOf("\nexport ", 10));
  assert.doesNotMatch(body, /fxRateAtOrder: "1\.00000000"/);
  assert.doesNotMatch(body, /unitPriceUsdMinor: BigInt\(q\.totalAmountMinor\)/);
  assert.match(body, /resolveOrderFx\(q\.currency, orderDate\)/);
  assert.match(body, /encumberPurchaseOrder\(tx,/);
  assert.match(body, /commitmentLedgerId,/);
});

test("comparison award requires a category per row + has a read-only preview", () => {
  const src = read("src/lib/development/server/procurement/quotation-comparison-actions.ts");
  assert.match(src, /costCategoryByPrId: z\.record/);
  assert.match(src, /Pick a budget category for every awarded row/);
  assert.match(src, /export async function previewQuotationAward/);
  assert.match(src, /revalidatePath\("\/development-os\/materials"\)/);
  const island = read("src/app/(development-app)/development-os/procurement/quotation-comparison/_matrix-island.tsx");
  // the money-creating call only happens from the confirm step
  const confirm = island.slice(island.indexOf("function handleConfirm"));
  assert.match(confirm.slice(0, 1200), /createPoFromQuotationComparison\(/);
  const review = island.slice(island.indexOf("function handleReview"), island.indexOf("function handleConfirm"));
  assert.doesNotMatch(review, /createPoFromQuotationComparison\(/);
  assert.match(island, /Confirm — create/);
});

test("PO payment books actual against the commitment's category", () => {
  const src = read("src/lib/development/server/po-money-actions.ts");
  const fn = src.slice(src.indexOf("export async function markPoPaidAction"));
  assert.match(fn, /categoryId,\s+relatedCommitmentId: categoryId \? po\.commitmentLedgerId : null/);
});

test("PO create/cancel are internal-only and cancel releases the reservation", () => {
  const src = read("src/lib/development/server/material-actions.ts");
  const create = src.slice(src.indexOf("export async function createMaterialPO"));
  assert.match(create.slice(0, 600), /await requireInternalUser\(\)/);
  const cancel = src.slice(src.indexOf("export async function cancelMaterialPO"));
  assert.match(cancel.slice(0, 1600), /await requireInternalUser\(\)/);
  assert.match(cancel.slice(0, 1600), /releasePoCommitment\(db, organizationId/);
  const enc = read("src/lib/development/server/procurement/po-encumbrance.ts");
  // only an un-paid reservation is released
  assert.match(enc, /inArray\(devCommitmentsLedger\.status, \["open"\]\)/);
});

test("budget report counts only the UNPAID part of commitments", () => {
  const src = read("src/lib/development/server/budget.ts");
  assert.match(src, /greatest\(cl\.amount_usd_minor - coalesce\(p\.paid, 0\), 0\)/);
  assert.match(src, /availableUsdMinor: \(budgeted - committed - actual\)\.toString\(\)/);
});
