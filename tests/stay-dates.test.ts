import assert from "node:assert/strict";
import { test } from "node:test";
import { baliDate, nightsBetween, stayDay, stayPhase } from "../src/lib/stay-dates";

test("the guest cabinet follows the Bali calendar day", () => {
  assert.equal(baliDate(new Date("2026-04-24T17:00:00Z")), "2026-04-25");
  assert.equal(baliDate(new Date("2026-04-24T15:59:00Z")), "2026-04-24");
});

test("each day of a stay has its own next step", () => {
  const at = (d: string) => stayPhase("2026-04-25", "2026-04-29", d);
  assert.deepEqual(
    ["2026-04-24", "2026-04-25", "2026-04-26", "2026-04-28", "2026-04-29", "2026-04-30"].map(at),
    ["before", "arrival", "stay", "stay", "departure", "after"],
  );
  assert.equal(nightsBetween("2026-04-28", "2026-05-01"), 3);
  assert.equal(stayDay("2026-04-05"), "5 Apr");
});
