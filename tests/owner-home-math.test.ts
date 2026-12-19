import { test } from "node:test";
import assert from "node:assert/strict";
import {
  monthlyNetSeries,
  usdCompactMajor,
} from "../src/features/owner-portal/owner-home-math";

test("monthlyNetSeries sums villas per month, zero-fills, crosses years", () => {
  const s = monthlyNetSeries(
    [
      { periodMonth: "2026-11-01", netUsd: 1000 },
      { periodMonth: "2026-11-01", netUsd: 250.5 },
      { periodMonth: "2027-01", netUsd: 700 },
      { periodMonth: "2025-01-01", netUsd: 999 }, // outside the window
      { periodMonth: null, netUsd: 5 },
    ],
    "2027-01",
    3,
  );
  assert.deepEqual(s, [
    { monthIso: "2026-11", label: "Nov", netUsd: 1250.5 },
    { monthIso: "2026-12", label: "Dec", netUsd: 0 },
    { monthIso: "2027-01", label: "Jan", netUsd: 700 },
  ]);
});

test("usdCompactMajor", () => {
  assert.equal(usdCompactMajor(0), "$0");
  assert.equal(usdCompactMajor(800.4), "$800");
  assert.equal(usdCompactMajor(12_430), "$12.4K");
  assert.equal(usdCompactMajor(1_250_000), "$1.25M");
  assert.equal(usdCompactMajor(-2_500), "−$2.5K");
});
