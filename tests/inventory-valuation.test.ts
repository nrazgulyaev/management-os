import { test } from "node:test";
import assert from "node:assert/strict";
import {
  replayItem, parseQty, formatQty, roundDiv, lineCost, positionsFrom, type ValuationMovement,
} from "../src/lib/development/inventory/valuation-pure";

const W = "W", S = "S", W2 = "W2";
let n = 0;
const mv = (type: string, q: string, o: Partial<ValuationMovement> = {}): ValuationMovement => ({
  id: `m${++n}`, type, qty: parseQty(q), fromLocationId: null, toLocationId: null,
  projectId: null, unitCostMinor: null, ...o,
});

test("parse/format qty + rounding half away from zero", () => {
  assert.equal(formatQty(parseQty("12.5")), "12.5000");
  assert.equal(parseQty("0.00005"), 1n);
  assert.equal(roundDiv(5n, 2n), 3n);
  assert.equal(roundDiv(-5n, 2n), -3n);
  assert.equal(roundDiv(7n, 3n), 2n);
  assert.equal(lineCost(parseQty("3"), 333n), 999n);
  assert.equal(lineCost(parseQty("0.5"), 333n), 167n);
});

test("WAC: two receipts then partial issue", () => {
  const r = replayItem([
    mv("received", "10", { toLocationId: W, unitCostMinor: 1000n }), // 10000
    mv("received", "10", { toLocationId: W, unitCostMinor: 1400n }), // 14000 -> 24000/20 = 1200
    mv("used", "5", { fromLocationId: W }), // 6000
  ]);
  assert.equal(r[1].valueAfterMinor, 24000n);
  assert.equal(r[2].costMinor, -6000n);
  assert.equal(r[2].valueAfterMinor, 18000n);
  assert.equal(r[2].qtyAfter, parseQty("15"));
});

test("issuing everything takes the exact residue (no rounding drift)", () => {
  const r = replayItem([
    mv("received", "3", { toLocationId: W, unitCostMinor: 3333n }), // 9999
    mv("used", "1", { fromLocationId: W }), // 3333
    mv("used", "1", { fromLocationId: W }), // 3333
    mv("used", "1", { fromLocationId: W }), // residue 3333
  ]);
  assert.equal(r[3].valueAfterMinor, 0n);
  const odd = replayItem([
    mv("received", "3", { toLocationId: W, unitCostMinor: 3334n }), // 10002 → ok
    mv("received", "0.0001", { toLocationId: W, unitCostMinor: 1n }),
    mv("used", "3.0001", { fromLocationId: W }),
  ]);
  assert.equal(odd[2].valueAfterMinor, 0n);
  assert.equal(odd[2].qtyAfter, 0n);
});

test("transfer moves cost, company value unchanged; in-leg == out-leg", () => {
  const r = replayItem([
    mv("received", "10", { toLocationId: W, unitCostMinor: 1000n }),
    mv("transferred", "4", { fromLocationId: W, toLocationId: W2 }),
    mv("issued_to_site", "2", { fromLocationId: W, toLocationId: S, projectId: "p1" }),
  ]);
  assert.equal(r[1].costMinor, -4000n);
  assert.equal(r[2].costMinor, 4000n);
  const pos = positionsFrom(r.map((e) => ({ ...e, itemId: "i" })));
  assert.equal(pos.reduce((s, p) => s + p.valueMinor, 0n), 10000n);
  assert.equal(r[3].projectId, "p1");
});

test("adjustments at WAC; adjust-up with no stock is unpriced", () => {
  const r = replayItem([
    mv("adjusted", "2", { toLocationId: W }),
    mv("received", "4", { toLocationId: W, unitCostMinor: 500n }),
    mv("adjusted", "2", { toLocationId: W }),
    mv("adjusted", "1", { fromLocationId: W }),
  ]);
  assert.equal(r[0].unpriced, true);
  assert.equal(r[0].costMinor, 0n);
  // 2 units @0 + 4 @500 = 2000 over 6 -> adjust-up 2 at 333.33 = 667
  assert.equal(r[2].costSource, "wac");
  assert.equal(r[2].costMinor, 667n);
});

test("negative stock flagged, never throws, WAC retained", () => {
  const r = replayItem([
    mv("received", "2", { toLocationId: W, unitCostMinor: 1000n }),
    mv("used", "3", { fromLocationId: W }),
    mv("used", "1", { fromLocationId: W }),
  ]);
  assert.equal(r[1].negativeStock, true);
  assert.equal(r[1].costMinor, -3000n);
  assert.equal(r[1].valueAfterMinor, -1000n);
  assert.equal(r[2].negativeStock, true);
  const none = replayItem([mv("used", "1", { fromLocationId: W })]);
  assert.equal(none[0].unpriced, true);
  assert.equal(none[0].negativeStock, true);
});

test("receipt without PO price valued at WAC fallback; reservations ignored", () => {
  const r = replayItem([
    mv("received", "10", { toLocationId: W, unitCostMinor: 1000n }),
    mv("received", "5", { toLocationId: W }),
    mv("reserved", "5", { toLocationId: W }),
  ]);
  assert.equal(r.length, 2);
  assert.equal(r[1].costSource, "wac_fallback");
  assert.equal(r[1].costMinor, 5000n);
});

test("deterministic + reconciliation: value == Σ in − Σ out of system", () => {
  const input = [
    mv("received", "7", { toLocationId: W, unitCostMinor: 1234n }),
    mv("transferred", "3", { fromLocationId: W, toLocationId: S }),
    mv("used", "2", { fromLocationId: S }),
    mv("received", "1.5", { toLocationId: W, unitCostMinor: 999n }),
    mv("lost", "0.5", { fromLocationId: W }),
  ];
  const a = replayItem(input), b = replayItem(input);
  assert.deepEqual(a, b);
  const total = positionsFrom(a.map((e) => ({ ...e, itemId: "i" }))).reduce((s, p) => s + p.valueMinor, 0n);
  const entering = a.filter((e) => e.movementType === "received").reduce((s, e) => s + e.costMinor, 0n);
  const leaving = a.filter((e) => ["used", "lost"].includes(e.movementType)).reduce((s, e) => s + e.costMinor, 0n);
  assert.equal(total, entering + leaving);
  assert.equal(a[a.length - 1].valueAfterMinor, a.filter((e) => e.locationId === W).reduce((s, e) => s + e.costMinor, 0n));
});
