import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alertThresholds, baliToday, bucketOf, currentThreshold, daysUntil, groupByBucket, summariseByVilla, toEntries, type RadarItem,
} from "../src/lib/compliance/compliance-pure";

const item = (o: Partial<RadarItem>): RadarItem => ({
  key: "register:" + Math.random(), source: "register", registerId: "x", villaId: null, villaName: null, category: "permit",
  title: "T", reference: null, expiry: null, status: "active", leadDays: 60, responsibleUserId: null, href: null, ...o,
});

test("baliToday uses Asia/Makassar (UTC+8), not UTC", () => {
  assert.equal(baliToday(new Date("2026-12-20T17:00:00Z")), "2026-12-21"); // 01:00 next day in Bali
  assert.equal(baliToday(new Date("2026-12-20T15:59:00Z")), "2026-12-20");
});
test("daysUntil", () => {
  assert.equal(daysUntil("2026-12-30", "2026-12-20"), 10);
  assert.equal(daysUntil("2026-12-20", "2026-12-20"), 0);
  assert.equal(daysUntil("2026-12-19", "2026-12-20"), -1);
  assert.equal(daysUntil("2027-03-01", "2027-02-28"), 1);
  assert.equal(daysUntil(null, "2026-12-20"), null);
  assert.equal(daysUntil("garbage", "2026-12-20"), null);
});
test("bucket boundaries", () => {
  const cases: [number | null, string][] = [[null, "none"], [-1, "overdue"], [0, "d30"], [30, "d30"], [31, "d60"], [60, "d60"], [61, "d90"], [90, "d90"], [91, "later"]];
  for (const [d, b] of cases) assert.equal(bucketOf(d), b, String(d));
});
test("toEntries drops renewed/archived and sorts most urgent first", () => {
  const e = toEntries([
    item({ title: "late", expiry: "2027-06-01" }), item({ title: "soon", expiry: "2026-12-25" }),
    item({ title: "gone", expiry: "2026-12-01", status: "archived" }), item({ title: "done", expiry: "2026-12-01", status: "renewed" }),
    item({ title: "noexp" }), item({ title: "over", expiry: "2026-12-01", status: "renewing" }),
  ], "2026-12-20");
  assert.deepEqual(e.map((x) => x.title), ["over", "soon", "late", "noexp"]);
  const g = groupByBucket(e);
  assert.equal(g.overdue.length, 1); assert.equal(g.d30.length, 1); assert.equal(g.later.length, 1); assert.equal(g.none.length, 1);
});
test("summary per villa counts overdue/30d", () => {
  const e = toEntries([
    item({ villaId: "a", villaName: "A", expiry: "2026-12-01" }), item({ villaId: "a", villaName: "A", expiry: "2026-12-25" }),
    item({ villaId: null, expiry: "2027-12-25" }),
  ], "2026-12-20");
  const s = summariseByVilla(e);
  assert.equal(s[0].villaName, "A"); assert.equal(s[0].overdue, 1); assert.equal(s[0].d30, 1); assert.equal(s[1].villaName, "Company-wide");
});
test("alert thresholds and current threshold", () => {
  assert.deepEqual(alertThresholds(60), [60, 30, 7, 0]);
  assert.deepEqual(alertThresholds(14), [30, 14, 7, 0]);
  assert.equal(currentThreshold(null, 60), null);
  assert.equal(currentThreshold(61, 60), null);
  assert.equal(currentThreshold(60, 60), 60);
  assert.equal(currentThreshold(45, 60), 60);
  assert.equal(currentThreshold(30, 60), 30);
  assert.equal(currentThreshold(8, 60), 30);
  assert.equal(currentThreshold(7, 60), 7);
  assert.equal(currentThreshold(3, 60), 7);
  assert.equal(currentThreshold(0, 60), 0);
  assert.equal(currentThreshold(-40, 60), 0);
  assert.equal(currentThreshold(100, 120), 120);
});
