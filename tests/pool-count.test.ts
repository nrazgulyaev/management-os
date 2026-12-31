import test from "node:test";
import assert from "node:assert/strict";
import { countPool, poolHint, poolText } from "../src/features/sales-types/pool-count";

const m = (villaId: string, from = "2000-01-01", to = "9999-12-31") => ({ villaId, code: villaId, from, to });
const free = new Map([["P1", [true, false, true]], ["P2", [false, false, true]]]);

test("free villas of a pool by night, and which ones", () => {
  const p = countPool({ id: "x", name: "3 bedrooms" }, [m("P1"), m("P2")], free, "2027-01-01", "2027-01-04")!;
  assert.deepEqual(p.nights.map(poolText), ["1 of 2", "0 of 2", "2 of 2"]);
  assert.deepEqual(p.nights.map(poolHint), ["Free: P1", "None of 2 villas is free", "Free: P1, P2"]);
});

test("a villa counts only while it is in the pool", () => {
  const p = countPool({ id: "x", name: "3 bedrooms" }, [m("P1", "2027-01-02"), m("P2", "2027-01-03")], free, "2027-01-01", "2027-01-04")!;
  assert.deepEqual(p.nights.map(poolText), ["", "0 of 1", "2 of 2"]);
  assert.equal(countPool({ id: "x", name: "3 bedrooms" }, [m("P1", "2028-01-01")], free, "2027-01-01", "2027-01-04"), null);
});
