import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  availableMinor,
  billsAdvice,
  statementCredit,
  topUpMinor,
  withRunningBalance,
  withdrawalRefusal,
} from "../src/features/owner-balance/balance-pure";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("a withdrawal is never more than the free balance", () => {
  assert.equal(withdrawalRefusal(100n, 100n, "IDR"), null);
  assert.match(withdrawalRefusal(101_00n, 100_00n, "IDR")!, /no more than IDR\s100/);
  for (const [amount, free] of [[0n, 100n], [-5n, 100n], [1n, 0n], [1n, -100n]] as const) {
    assert.ok(withdrawalRefusal(amount, free, "IDR"), `${amount} of ${free}`);
  }
});

test("money under a dispute or already being withdrawn is not free", () => {
  assert.equal(availableMinor({ balanceMinor: 100n, heldMinor: 30n, reservedMinor: 50n }), 20n);
  assert.ok(availableMinor({ balanceMinor: 100n, heldMinor: 80n, reservedMinor: 50n }) <= 0n);
});

test("withdrawing too much for next month's bills warns, but does not refuse", () => {
  assert.equal(billsAdvice(80n, 100n, 20n), null);
  const all = billsAdvice(100n, 100n, 20n);
  assert.equal(all?.leftMinor, 0n);
  assert.equal(all?.shortMinor, 20n);
  assert.equal(billsAdvice(90n, 100n, 20n)?.shortMinor, 10n);
  // The bills are not known yet: only an empty balance is worth a warning.
  assert.equal(billsAdvice(100n, 100n, null)?.shortMinor, null);
  assert.equal(billsAdvice(99n, 100n, null), null);
});

test("a balance below zero asks for exactly the missing sum", () => {
  assert.equal(topUpMinor(-745n), 745n);
  assert.equal(topUpMinor(0n), 0n);
  assert.equal(topUpMinor(10n), 0n);
});

test("a month of bills without income takes money off the balance; a voided one takes nothing", () => {
  assert.equal(statementCredit({ status: "sent", ownerState: "pending", netPayoutMinor: -400n }), -400n);
  assert.equal(statementCredit({ status: "voided", ownerState: "pending", netPayoutMinor: 400n }), 0n);
});

test("history shows the balance each entry left, newest first", () => {
  const row = (id: string, date: string, amountMinor: bigint, currency = "IDR") =>
    ({ id, date, amountMinor, currency, title: id, note: null, statementId: null }) as never;
  const out = withRunningBalance([row("a", "2026-11-05", 100n), row("u", "2026-12-04", 7n, "USD"), row("c", "2026-12-05", -30n)]);
  assert.deepEqual(out.map((e) => [e.id, e.afterMinor]), [["c", 70n], ["u", 7n], ["a", 100n]]);
});

test("every way money leaves the balance locks the owner first", () => {
  const finance = read("src/features/finance/actions.ts");
  const owner = read("src/features/owner-balance/owner-actions.ts");
  assert.match(owner, /lockOwner\([\s\S]*reserveRefusal\([\s\S]*insert\(payoutLines\)/);
  assert.match(finance, /lockOwner\([\s\S]*reserveRefusal\(/);
  assert.match(finance, /releaseRefusal\([\s\S]*postPayout\(/);
  // Viewing as an owner must not move the owner's money.
  assert.equal(owner.match(/export async function/g)?.length, owner.match(/await requireOwnerWrite\(/g)?.length);
});

test("the table is closed to the public API and a payout is posted once", () => {
  const sql = read("drizzle/0263_owner_balance.sql");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /UNIQUE INDEX[^;]*payout_line_id/i);
  assert.match(sql, /on_balance boolean NOT NULL DEFAULT false/i);
});
