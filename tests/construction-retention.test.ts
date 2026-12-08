/**
 * Phase 4 #4 — retention (holdback) on vendor bills: amount maths, the
 * payable cap, aging excludes held retention, and the wiring (migration,
 * payment gate, release action is gated + audited).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  computeRetentionMinor,
  dueOutstandingMinor,
  heldRetentionMinor,
  isAwaitingRetentionRelease,
  payableCapMinor,
  payableNowMinor,
} from "../src/lib/development/server/invoices/retention-pure";

const read = (p: string) => readFileSync(p, "utf8");
const B = (n: number) => BigInt(n);

test("retention amount: % of subtotal, exact on 2-dp percents, capped", () => {
  assert.equal(computeRetentionMinor(B(1_000_000), B(1_110_000), 5), B(50_000));
  assert.equal(computeRetentionMinor(B(1_000_000), B(1_000_000), 7.5), B(75_000));
  assert.equal(computeRetentionMinor(B(333), B(333), 10), B(33)); // floors
  assert.equal(computeRetentionMinor(B(1_000), B(1_000), 0), B(0));
  assert.equal(computeRetentionMinor(B(0), B(0), 10), B(0));
  assert.throws(() => computeRetentionMinor(B(1_000), B(1_000), 60));
});

test("payable cap: held retention is not payable until released", () => {
  const s = { totalMinor: B(1_100), paidMinor: B(0), retentionMinor: B(100), retentionReleasedMinor: B(0) };
  assert.equal(heldRetentionMinor(s), B(100));
  assert.equal(payableCapMinor(s), B(1_000));
  assert.equal(payableNowMinor(s), B(1_000));
  assert.equal(isAwaitingRetentionRelease(s), false);

  const paidToCap = { ...s, paidMinor: B(1_000) };
  assert.equal(payableNowMinor(paidToCap), B(0));
  assert.equal(isAwaitingRetentionRelease(paidToCap), true);
  assert.equal(dueOutstandingMinor(paidToCap), B(0)); // nothing DUE for aging

  const partRelease = { ...paidToCap, retentionReleasedMinor: B(40) };
  assert.equal(heldRetentionMinor(partRelease), B(60));
  assert.equal(payableNowMinor(partRelease), B(40));
  assert.equal(dueOutstandingMinor(partRelease), B(40));

  const fullRelease = { ...paidToCap, retentionReleasedMinor: B(100) };
  assert.equal(payableNowMinor(fullRelease), B(100));
  assert.equal(isAwaitingRetentionRelease(fullRelease), false);
});

test("bills without retention behave exactly as before", () => {
  const s = { totalMinor: B(500), paidMinor: B(200), retentionMinor: B(0), retentionReleasedMinor: B(0) };
  assert.equal(payableNowMinor(s), B(300));
  assert.equal(dueOutstandingMinor(s), B(300));
});

test("wiring: migration, payment gate, release action, aging", () => {
  const mig = read("drizzle/0193_vendor_bill_retention.sql");
  assert.match(mig, /retention_minor bigint NOT NULL DEFAULT 0/);
  assert.match(mig, /retention_released_minor <= retention_minor/);

  const bills = read("src/lib/development/server/invoices/vendor-bills.ts");
  assert.match(bills, /newPaid > payableCapMinor\(retention\)/);
  assert.match(bills, /export async function releaseRetentionInTx/);
  assert.match(bills, /releaseRetentionInTx[\s\S]*?\.for\("update"\)/);

  const actions = read("src/lib/development/server/invoices/invoice-actions.ts");
  const rel = actions.slice(actions.indexOf("export async function releaseRetention"));
  assert.match(rel.slice(0, 1500), /requireInternalUser\(\)/);
  assert.match(rel.slice(0, 1500), /requireOrgId\(\)/);
  assert.match(rel.slice(0, 2000), /dev_invoice\.retention_release/);
  assert.match(actions, /Retention applies to vendor bills/);

  const aging = read("src/lib/development/server/general-ledger/aging.ts");
  assert.match(aging, /dueOutstandingMinor\(/);
});
