import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyStates,
  approxUsd,
  countByKind,
  daysBetween,
  filterByKind,
  itemKey,
  rankItems,
  scoreItem,
  snoozeUntil,
  type AttentionItem,
  type ItemState,
} from "../src/features/attention/attention-pure";

const mk = (o: Partial<AttentionItem> = {}): AttentionItem => ({
  key: itemKey("task_overdue", o.entityId ?? "e1"),
  kind: "task_overdue",
  entityId: "e1",
  title: "t",
  detail: "",
  href: "/x",
  severity: "medium",
  ageDays: 0,
  moneyMinor: null,
  currency: null,
  fingerprint: "f1",
  ...o,
});

test("score: severity dominates, age and money raise it", () => {
  assert.ok(scoreItem(mk({ severity: "critical" })) > scoreItem(mk({ severity: "high" })));
  assert.ok(scoreItem(mk({ ageDays: 30 })) > scoreItem(mk({ ageDays: 1 })));
  assert.ok(scoreItem(mk({ moneyMinor: 5_000_000, currency: "USD" })) > scoreItem(mk()));
  assert.equal(scoreItem(mk({ severity: "low" })), 1);
});

test("score: age is capped at 60 days; no money / non-positive money is neutral", () => {
  assert.equal(scoreItem(mk({ ageDays: 60 })), scoreItem(mk({ ageDays: 500 })));
  assert.equal(scoreItem(mk({ moneyMinor: -5, currency: "USD" })), scoreItem(mk()));
});

test("approxUsd normalises IDR so a rupiah amount does not outrank dollars", () => {
  assert.ok(approxUsd(1_600_000_000, "IDR") < 2_000 + 1);
  assert.equal(approxUsd(10_000, "USD"), 100);
  assert.equal(approxUsd(null, "USD"), 0);
});

test("rankItems sorts by score desc with stable tie-break", () => {
  const ranked = rankItems([
    mk({ entityId: "a", key: "k:a", severity: "low" }),
    mk({ entityId: "b", key: "k:b", severity: "critical" }),
    mk({ entityId: "c", key: "k:c", severity: "high", ageDays: 20, moneyMinor: 100_000_000, currency: "USD" }),
  ]);
  assert.deepEqual(ranked.map((r) => r.entityId), ["c", "b", "a"]);
});

test("snooze hides until the date; dismissed hides forever; changed fingerprint re-surfaces", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const it = mk({ key: "task_overdue:e1" });
  const st = (s: Partial<ItemState>): ItemState => ({
    itemKey: "task_overdue:e1", fingerprint: "f1", action: "snoozed",
    snoozedUntil: new Date("2026-12-25T00:00:00Z"), ...s,
  });
  assert.equal(applyStates([it], [st({})], now).hidden.length, 1);
  assert.equal(applyStates([it], [st({ snoozedUntil: new Date("2026-12-19T00:00:00Z") })], now).visible.length, 1, "snooze expired");
  assert.equal(applyStates([it], [st({ action: "dismissed", snoozedUntil: null })], now).hidden.length, 1);
  assert.equal(applyStates([it], [st({ fingerprint: "OLD" })], now).visible.length, 1, "state changed");
  assert.equal(applyStates([it], [st({ action: "dismissed", snoozedUntil: null, fingerprint: "OLD" })], now).visible.length, 1);
  assert.equal(applyStates([it], [], now).visible.length, 1);
});

test("countByKind / filterByKind", () => {
  const items = [mk({ kind: "job_failed" }), mk({ kind: "job_failed" }), mk({ kind: "task_overdue" })];
  assert.deepEqual(countByKind(items), { job_failed: 2, task_overdue: 1 });
  assert.equal(filterByKind(items, "job_failed").length, 2);
  assert.equal(filterByKind(items, null).length, 3);
});

test("daysBetween + snoozeUntil", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  assert.equal(daysBetween("2026-12-10T12:00:00Z", now), 10);
  assert.equal(daysBetween(null, now), 0);
  assert.equal(daysBetween("2027-01-01T00:00:00Z", now), 0);
  assert.equal(snoozeUntil("3d", now)?.toISOString(), "2026-12-23T12:00:00.000Z");
});
