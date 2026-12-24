import { test } from "node:test";
import assert from "node:assert/strict";
import {
  areaPaths,
  lastChangePct,
  nightCellKind,
} from "../src/components/dashboard/overview-charts-math";

test("areaPaths: max touches pad, zero sits on the baseline", () => {
  const { points, line, area } = areaPaths([0, 50, 100], 200, 100, 10);
  assert.deepEqual(points, [
    { x: 0, y: 100 },
    { x: 100, y: 55 },
    { x: 200, y: 10 },
  ]);
  assert.equal(line, "M0 100 L100 55 L200 10");
  assert.equal(area, "M0 100 L100 55 L200 10 L200 100 L0 100 Z");
});

test("areaPaths: empty, single value, all-zero and junk input stay safe", () => {
  assert.deepEqual(areaPaths([], 100, 50), { line: "", area: "", points: [] });
  const one = areaPaths([7], 100, 50);
  assert.equal(one.points.length, 2);
  assert.equal(one.points[0].y, one.points[1].y);
  for (const p of areaPaths([0, 0, 0], 100, 50).points) assert.equal(p.y, 50);
  for (const p of areaPaths([Number.NaN, -5, 10], 100, 50).points) {
    assert.ok(Number.isFinite(p.y) && p.y >= 0 && p.y <= 50);
  }
});

test("nightCellKind: check-out night is free, priority confirmed > owner > hold", () => {
  const blocks = [
    { kind: "hold" as const, checkIn: "2026-12-20", checkOut: "2026-12-24" },
    { kind: "owner" as const, checkIn: "2026-12-22", checkOut: "2026-12-23" },
    { kind: "confirmed" as const, checkIn: "2026-12-21", checkOut: "2026-12-22" },
  ];
  assert.equal(nightCellKind(blocks, "2026-12-19"), "free");
  assert.equal(nightCellKind(blocks, "2026-12-20"), "hold");
  assert.equal(nightCellKind(blocks, "2026-12-21"), "confirmed");
  assert.equal(nightCellKind(blocks, "2026-12-22"), "owner");
  assert.equal(nightCellKind(blocks, "2026-12-23"), "hold");
  assert.equal(nightCellKind(blocks, "2026-12-24"), "free");
  assert.equal(nightCellKind([], "2026-12-24"), "free");
});

test("lastChangePct: month-over-month change, null without a usable base", () => {
  assert.equal(lastChangePct([100, 112]), 12);
  assert.equal(lastChangePct([200, 150]), -25);
  assert.equal(lastChangePct([0, 50]), null);
  assert.equal(lastChangePct([50]), null);
  assert.equal(lastChangePct([]), null);
});

test("nightCellKind: a double booking wins over everything", () => {
  const blocks = [
    { kind: "confirmed" as const, checkIn: "2026-12-20", checkOut: "2026-12-22" },
    { kind: "conflict" as const, checkIn: "2026-12-21", checkOut: "2026-12-23" },
  ];
  assert.equal(nightCellKind(blocks, "2026-12-21"), "conflict");
});
