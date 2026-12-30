import test from "node:test";
import assert from "node:assert/strict";
import { stockByItem, stockLevel, stockState } from "../src/components/inventory/stock-rows";

test("the tile is half full at the buying limit", () => {
  assert.equal(stockLevel(10, 10), 0.5);
  assert.equal(stockLevel(40, 10), 1);
  assert.equal(stockLevel(0, null), 0);
  assert.equal(stockLevel(3, null), 1);
});

test("an item is low by its total, not by one shelf", () => {
  const items = stockByItem([
    { itemId: "a", quantity: 34, reorderPoint: 40 },
    { itemId: "a", quantity: 9, reorderPoint: 40 },
  ]);
  const a = items.get("a")!;
  assert.equal(a.quantity, 43);
  assert.equal(stockState(a.quantity, a.reorderPoint).label, "Enough");
  assert.equal(stockState(40, 40).label, "Running low");
  assert.equal(stockState(0, null).label, "None left");
});
