import test from "node:test";
import assert from "node:assert/strict";
import { COMMON_RHYTHMS, commonDays, commonDue, commonFrequency } from "../src/features/villa-care/common-areas-pure";
import { computeNextDueOn } from "../src/features/operations/scheduling";

test("every rhythm on the screen survives the database and moves the next day by itself", () => {
  for (const { days } of COMMON_RHYTHMS.filter((r) => r.days > 0)) {
    const row = commonFrequency(days);
    assert.equal(commonDays({ status: "active", ...row }), days);
    const next = computeNextDueOn({ frequency: row.frequency as "daily", intervalDays: row.intervalDays, from: "2026-12-30" });
    assert.equal((Date.parse(next) - Date.parse("2026-12-30")) / 86_400_000, days);
  }
  assert.equal(commonDays({ status: "paused", ...commonFrequency(1) }), 0);
});

test("the visit is planned from 08:00 in Bali", () => {
  assert.equal(commonDue("2026-12-30").toISOString(), "2026-12-30T01:30:00.000Z");
});
