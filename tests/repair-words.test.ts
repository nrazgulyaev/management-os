import test from "node:test";
import assert from "node:assert/strict";
import { groupRepairs, repairDeadline, repairState } from "../src/features/maintenance/repair-words";

const now = new Date("2026-12-29T12:00:00Z");
const t = (status: string, severity: string, reportedAt: string) => ({ status, severity, reportedAt });

test("a ticket past its time is late, one inside it is not", () => {
  const late = repairDeadline(t("open", "p1", "2026-12-28T12:00:00Z"), now)!;
  assert.equal(late.late, true);
  assert.equal(late.label, "16 hours late");
  assert.equal(late.share, 1);
  assert.equal(late.dueAt, "2026-12-28T20:00:00.000Z");
  const fine = repairDeadline(t("in_progress", "p2", "2026-12-28T12:00:00Z"), now)!;
  assert.equal(fine.late, false);
  assert.equal(fine.label, "24 hours left");
  assert.equal(fine.share, 0.5);
});

test("a fixed ticket and an unknown severity have no deadline", () => {
  assert.equal(repairDeadline(t("resolved", "p0", "2026-12-01T12:00:00Z"), now), null);
  assert.equal(repairDeadline(t("open", "whatever", "2026-12-01T12:00:00Z"), now), null);
});

test("groups go late, in time, done, and empty ones are left out", () => {
  const groups = groupRepairs([t("closed", "p0", "2026-12-01T00:00:00Z"), t("open", "p3", "2026-12-28T00:00:00Z"), t("open", "p0", "2026-12-28T00:00:00Z")], now);
  assert.deepEqual(groups.map((g) => [g.id, g.tickets.length]), [["late", 1], ["open", 1], ["done", 1]]);
  assert.deepEqual(groupRepairs([], now), []);
});

test("every state has a plain name", () => {
  assert.equal(repairState("waiting_parts").label, "Waiting for parts");
  assert.equal(repairState("some_new_state").label, "some new state");
});
