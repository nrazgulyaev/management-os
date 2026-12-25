import test from "node:test";
import assert from "node:assert/strict";
import { blockSpan, lanes, occupancy } from "@/features/bookings/occupancy";
import { groupTasks, taskGroup } from "@/features/operations/task-groups";
import { showTotals } from "@/features/finance/totals";

const TODAY = "2026-12-25";
const block = (checkIn: string, checkOut: string, extra = {}) => ({ checkIn, checkOut, kind: "booking", code: "B", ...extra });
const rows = (...blocks: object[][]) => blocks.map((b, i) => ({ villaId: `v${i}`, blocks: b })) as unknown as Parameters<typeof occupancy>[0];

test("a stay is cut to the window and the check-out day stays free", () => {
  assert.deepEqual(blockSpan(block("2026-12-23", "2026-12-27"), TODAY, 14), { from: 0, to: 2 });
  assert.deepEqual(blockSpan(block("2027-01-07", "2027-01-20"), TODAY, 14), { from: 13, to: 14 });
  assert.equal(blockSpan(block("2026-12-20", TODAY), TODAY, 14), null);
  assert.equal(blockSpan(block("2027-01-08", "2027-01-10"), TODAY, 14), null);
});

test("a night taken twice counts once, a clash not at all, a hold is no arrival", () => {
  const o = occupancy(
    rows(
      [block("2026-12-25", "2026-12-27"), block("2026-12-26", "2026-12-28", { kind: "conflict" })],
      [block("2026-12-26", "2026-12-27", { kind: "hold", code: null }), block("2026-12-26", "2026-12-27", { code: null })],
    ),
    TODAY,
    3,
  );
  assert.deepEqual(o, { freeByNight: [1, 0, 2], takenNights: 3, allNights: 6, arrivals: 1 });
});

test("stays that share a night get their own lane; back-to-back stays share one", () => {
  const laid = lanes([block("2026-12-27", "2026-12-29"), block("2026-12-25", "2026-12-27"), block("2026-12-26", "2026-12-28")]);
  assert.deepEqual(laid.map((l) => l.lane), [0, 1, 0]);
});

test("tasks go under the day they are due; today's finished work stays with today", () => {
  const t = (status: string, scheduledFor: string | null) => ({ status, scheduledFor });
  assert.equal(taskGroup(t("open", "2026-12-24"), TODAY), "late");
  assert.equal(taskGroup(t("completed", "2026-12-24"), TODAY), "closed");
  assert.equal(taskGroup(t("approved", TODAY), TODAY), "today");
  assert.equal(taskGroup(t("cancelled", TODAY), TODAY), "closed");
  assert.equal(taskGroup(t("open", "2026-12-26"), TODAY), "tomorrow");
  assert.equal(taskGroup(t("open", null), TODAY), "undated");
  const groups = groupTasks([t("completed", TODAY), t("open", TODAY), t("open", "2026-12-20")], TODAY);
  assert.deepEqual(groups.map((g) => [g.id, g.tasks.map((x) => x.status)]), [["late", ["open"]], ["today", ["open", "completed"]]]);
});

test("amounts in different currencies are listed, not added", () => {
  const shown = showTotals([
    { amountMinor: 20_000_000_00n, currency: "IDR" },
    { amountMinor: 5_000_000_00n, currency: "IDR" },
    { amountMinor: 1_200_00n, currency: "USD" },
  ]).replace(/\s/g, " ");
  assert.equal(shown, "IDR 25.0M + $1,200.00");
  assert.equal(showTotals([]), "0");
});
