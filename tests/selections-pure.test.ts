import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buyerCanChange, buyerCanSubmit, canReview, daysUntilDeadline, formatDelta, formatUsdMinor, isCategoryLocked,
  isSafeImageUrl, optionAppliesToUnitType, parseUsdToMinor, sumUpgrades, todayWita, usdMinorToInput,
} from "../src/lib/development/selections/selections-pure";

test("todayWita rolls over at 16:00 UTC", () => {
  assert.equal(todayWita(new Date("2026-12-20T15:59:00Z")), "2026-12-20");
  assert.equal(todayWita(new Date("2026-12-20T16:00:00Z")), "2026-12-21");
});

test("deadline day is inclusive; day after is locked; no deadline never locks", () => {
  assert.equal(isCategoryLocked("2026-12-20", new Date("2026-12-20T15:00:00Z")), false);
  assert.equal(isCategoryLocked("2026-12-20", new Date("2026-12-20T16:00:00Z")), true);
  assert.equal(isCategoryLocked(null, new Date("2030-01-01T00:00:00Z")), false);
  assert.equal(daysUntilDeadline("2026-12-25", new Date("2026-12-20T00:00:00Z")), 5);
  assert.equal(daysUntilDeadline("2026-12-19", new Date("2026-12-20T00:00:00Z")), -1);
  assert.equal(daysUntilDeadline(null), null);
});

test("unit type applicability", () => {
  assert.equal(optionAppliesToUnitType([], null), true);
  assert.equal(optionAppliesToUnitType(["t1"], "t1"), true);
  assert.equal(optionAppliesToUnitType(["t1"], "t2"), false);
  assert.equal(optionAppliesToUnitType(["t1"], null), false);
});

test("buyer edit / submit / review gating", () => {
  assert.equal(buyerCanChange(null, false), true);
  assert.equal(buyerCanChange("draft", false), true);
  assert.equal(buyerCanChange("rejected", false), true);
  assert.equal(buyerCanChange("submitted", false), false);
  assert.equal(buyerCanChange("approved", false), false);
  assert.equal(buyerCanChange("draft", true), false);
  assert.equal(buyerCanSubmit("draft", false), true);
  assert.equal(buyerCanSubmit("draft", true), false);
  assert.equal(buyerCanSubmit("rejected", false), false);
  assert.equal(canReview("submitted"), true);
  assert.equal(canReview("draft"), false);
  assert.equal(canReview("approved"), false);
});

test("sumUpgrades is exact bigint and excludes rejected by default", () => {
  const rows = [
    { status: "draft" as const, priceDeltaUsdMinor: 120_000n },
    { status: "approved" as const, priceDeltaUsdMinor: 5_000_000_000_001n },
    { status: "rejected" as const, priceDeltaUsdMinor: 999n },
    { status: "submitted" as const, priceDeltaUsdMinor: 0n },
  ];
  assert.equal(sumUpgrades(rows), 5_000_000_120_001n);
  assert.equal(sumUpgrades(rows, ["approved"]), 5_000_000_000_001n);
});

test("money formatting and parsing", () => {
  assert.equal(formatUsdMinor(120_000n), "$1,200");
  assert.equal(formatUsdMinor(120_050n), "$1,200.50");
  assert.equal(formatDelta(0n), "Included");
  assert.equal(formatDelta(250_000n), "+$2,500");
  assert.equal(parseUsdToMinor("1,200.5"), 120_050n);
  assert.equal(parseUsdToMinor("0"), 0n);
  assert.equal(parseUsdToMinor("-5"), null);
  assert.equal(parseUsdToMinor("1.234"), null);
  assert.equal(parseUsdToMinor("abc"), null);
});

test("image urls must be https", () => {
  assert.equal(isSafeImageUrl("https://x.test/a.jpg"), true);
  assert.equal(isSafeImageUrl("http://x.test/a.jpg"), false);
  assert.equal(isSafeImageUrl("not a url"), false);
});

test("usdMinorToInput round-trips parseUsdToMinor", () => {
  for (const v of [0n, 5n, 150_000n, 320_050n, 1_270_050n]) assert.equal(parseUsdToMinor(usdMinorToInput(v)), v);
  assert.equal(usdMinorToInput(320_050n), "3200.50");
});
