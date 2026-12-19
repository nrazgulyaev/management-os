import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deriveUnitSaleStatus,
  fillMonths,
  monthShort,
  trendPaths,
  usdCompact,
} from "../src/lib/development/server/cabinets/sales-portfolio-math";

test("deriveUnitSaleStatus: signed wins, then contract-in-progress / reservation", () => {
  assert.equal(deriveUnitSaleStatus({ signed: true, contractInProgress: true, reserved: true }), "sold");
  assert.equal(deriveUnitSaleStatus({ signed: false, contractInProgress: true, reserved: false }), "reserved");
  assert.equal(deriveUnitSaleStatus({ signed: false, contractInProgress: false, reserved: true }), "reserved");
  assert.equal(deriveUnitSaleStatus({ signed: false, contractInProgress: false, reserved: false }), "available");
});

test("fillMonths: zero-fills gaps across a year boundary, keeps order", () => {
  const rows = [
    { monthIso: "2026-11", v: 5 },
    { monthIso: "2027-01", v: 7 },
  ];
  const out = fillMonths(rows, "2027-01", 4, (monthIso) => ({ monthIso, v: 0 }));
  assert.deepEqual(
    out.map((r) => `${r.monthIso}:${r.v}`),
    ["2026-10:0", "2026-11:5", "2026-12:0", "2027-01:7"],
  );
});

test("monthShort + usdCompact formatting", () => {
  assert.equal(monthShort("2026-12"), "Dec");
  assert.equal(monthShort("2027-01"), "Jan");
  assert.equal(usdCompact(0n), "$0");
  assert.equal(usdCompact(80_000n), "$800");
  assert.equal(usdCompact(4_500_000n), "$45K");
  assert.equal(usdCompact(123_456_789n), "$1.23M");
  assert.equal(usdCompact(2_500_000_000n), "$25.0M");
});

test("trendPaths: max touches pad, zero on baseline, single value flat", () => {
  const { points } = trendPaths([0, 50, 100], 200, 100, 10);
  assert.deepEqual(points, [
    { x: 0, y: 100 },
    { x: 100, y: 55 },
    { x: 200, y: 10 },
  ]);
  const one = trendPaths([5], 100, 50);
  assert.equal(one.points.length, 2);
  assert.equal(one.points[0].y, one.points[1].y);
  assert.equal(trendPaths([], 10, 10).line, "");
});
