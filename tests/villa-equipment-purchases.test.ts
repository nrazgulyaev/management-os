import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aboveLimit,
  costParts,
  cutSplit,
  equippedShare,
  lineSum,
  needFor,
  orderMessage,
  orderNeedsYes,
  planHandOut,
  planPurchase,
  shareOut,
  splitRange,
  whatsappNumber,
  type EquipmentCell,
} from "../src/features/procurement/purchase-pure";

const cell = (villaId: string, need: number, have: number, coming = 0, itemId = "towel"): EquipmentCell => ({ villaId, itemId, need, have, coming });

describe("what a villa must have", () => {
  it("counts by bedrooms, bathrooms and guests", () => {
    const villa = { bedrooms: 3, bathrooms: 2 };
    assert.equal(needFor(villa, "villa", 1), 1);
    assert.equal(needFor(villa, "bedroom", 3), 9);
    assert.equal(needFor(villa, "bathroom", 1), 2);
    assert.equal(needFor(villa, "guest", 2), 12);
    assert.equal(needFor({ bedrooms: 3, bathrooms: null }, "bathroom", 1), 3);
    assert.equal(needFor(villa, "bedroom", 0.1), 1);
  });

  it("extra towels in one villa do not hide a gap in another", () => {
    assert.equal(equippedShare([cell("a", 2, 10), cell("b", 2, 0)]), 0.5);
    assert.equal(equippedShare([]), 1);
  });
});

describe("hand out and buy", () => {
  const store = [{ locationId: "s", itemId: "towel", quantity: 5 }];
  it("hands out only what the store has", () => {
    assert.deepEqual(planHandOut([cell("a", 4, 0), cell("b", 4, 0)], store).map((m) => [m.villaId, m.quantity]), [["a", 4], ["b", 1]]);
  });
  it("buys what neither the store nor an open purchase covers", () => {
    assert.deepEqual(planPurchase([cell("a", 4, 0), cell("b", 4, 0, 1)], store), [{ itemId: "towel", quantity: 2, split: [{ villaId: "b", quantity: 2 }] }]);
    assert.deepEqual(planPurchase([cell("a", 4, 4)], []), []);
  });
});

describe("a line split between villas", () => {
  const split = [{ villaId: "a", quantity: 3 }, { villaId: "b", quantity: 2 }];
  it("a second delivery continues where the first one stopped", () => {
    assert.deepEqual(splitRange(split, 0, 4), { villas: [{ villaId: "a", quantity: 3 }, { villaId: "b", quantity: 1 }], rest: 0 });
    assert.deepEqual(splitRange(split, 4, 7), { villas: [{ villaId: "b", quantity: 1 }], rest: 2 });
  });
  it("shrinks with the line", () => assert.deepEqual(cutSplit(split, 4), [{ villaId: "a", quantity: 3 }, { villaId: "b", quantity: 1 }]));
});

describe("money", () => {
  it("multiplies exactly", () => {
    assert.equal(lineSum(1.5, 101n), 152n);
    assert.equal(lineSum(3, null), 0n);
  });
  it("shares without losing anything", () => {
    assert.deepEqual(shareOut(100n, [1n, 1n, 1n]), [34n, 33n, 33n]);
    assert.deepEqual(shareOut(100n, [0n, 0n]), [0n, 0n]);
  });

  const line = { description: "Towel", quantity: 4, unitMinor: 100n, expenseType: "towel_replacement", split: [{ villaId: "a", quantity: 3 }, { villaId: "b", quantity: 1 }] };
  it("bills each owner for their villa, delivery included", () => {
    const r = costParts([line], 440n, "owner", null);
    assert.ok("parts" in r);
    assert.deepEqual(r.parts.map((p) => [p.villaId, p.amountMinor]), [["a", 330n], ["b", 110n]]);
  });
  it("never bills an owner without knowing the villa", () => {
    assert.ok("error" in costParts([{ ...line, split: null }], 400n, "owner", null));
    assert.ok("parts" in costParts([{ ...line, split: null }], 400n, "owner", "a"));
  });
  it("refuses to divide when a price is unknown", () => {
    assert.ok("error" in costParts([line, { ...line, unitMinor: null }], 400n, "shared", null));
  });
});

describe("the limit", () => {
  const limit = { amountMinor: 1000n, currency: "IDR" };
  it("counts what cannot be compared as above it", () => {
    assert.equal(aboveLimit(limit, 1000n, "IDR", false), false);
    assert.equal(aboveLimit(limit, 1001n, "IDR", false), true);
    assert.equal(aboveLimit(limit, 1n, "USD", false), true);
    assert.equal(aboveLimit(limit, 1n, "IDR", true), true);
  });
  it("asks again when an order grows past the approved sum", () => {
    const order = { totalMinor: 2000n, currency: "IDR", unpriced: false, approvedMinor: 2000n };
    assert.equal(orderNeedsYes(limit, order), false);
    assert.equal(orderNeedsYes(limit, { ...order, totalMinor: 2001n }), true);
    assert.equal(orderNeedsYes(limit, { ...order, approvedMinor: null }), true);
    assert.equal(orderNeedsYes(null, { ...order, approvedMinor: null }), false);
  });
});

describe("writing to the supplier", () => {
  it("reads Indonesian numbers", () => {
    assert.equal(whatsappNumber("0812-0000-0001"), "6281200000001");
    assert.equal(whatsappNumber("+62 812 0000 0001"), "6281200000001");
    assert.equal(whatsappNumber("123"), null);
  });
  it("lists the goods without prices", () => {
    const text = orderMessage({ company: "Demo", contact: "Ibu Ratna", poCode: "PO-1", needBy: null, lines: [{ description: "Towel", quantity: 12, unit: "pcs" }] });
    assert.match(text, /Halo Ibu Ratna/);
    assert.match(text, /1\. Towel: 12 pcs/);
  });
});
