import assert from "node:assert/strict";
import { test } from "node:test";
import { billBearer, billSaid, expenseTypeOf, hasMeter, isOpenBill, usedMore } from "../src/features/utilities/words";

test("only accounts with a meter have to be read", () => {
  assert.equal(hasMeter({ utilityType: "electricity", tokenMeter: false }), true);
  assert.equal(hasMeter({ utilityType: "internet", tokenMeter: false }), false);
  assert.equal(hasMeter({ utilityType: "other", tokenMeter: true }), true);
});

test("an open bill is late the day after it had to be paid", () => {
  const bill = { status: "open", dueDate: "2026-12-30" };
  assert.equal(billSaid(bill, "2026-12-29").label, "To pay");
  assert.equal(billSaid(bill, "2026-12-30").label, "Pay today");
  assert.equal(billSaid(bill, "2026-12-31").label, "Late");
  assert.equal(billSaid({ ...bill, status: "paid" }, "2027-02-01").label, "Paid");
  assert.equal(isOpenBill({ status: "cancelled" }), false);
});

test("a jump is said in words", () => assert.equal(usedMore({ pct: 0.634 }), "Used 63% more"));

test("a bill of the common areas is the owners' cost, a bill of the office is ours", () => {
  const common = { villaId: null, projectId: "p", serves: "common" as const };
  assert.equal(billBearer(common, false), "shared");
  assert.equal(billBearer({ ...common, serves: "office" }, false), "company");
  assert.equal(billBearer({ ...common, serves: "office" }, true), "shared");
  assert.equal(billBearer({ ...common, villaId: "v" }, false), "owner");
  assert.equal(billBearer({ ...common, projectId: null }, false), "company");
});

test("a paid bill has the kind the service charge looks for", () => {
  assert.deepEqual(["electricity", "water", "gas"].map(expenseTypeOf), ["electricity", "water", "gas"]);
  assert.equal(expenseTypeOf("waste"), "utilities");
});
