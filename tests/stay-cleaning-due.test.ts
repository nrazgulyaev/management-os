import test from "node:test";
import assert from "node:assert/strict";
import { stayCleaningDue } from "../src/features/operations/workday-pure";

const days = (every: number | null) => ["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05", "2027-01-06"].filter((d) => stayCleaningDue(every, "2027-01-01", "2027-01-05", d)).map((d) => d.slice(8));

test("a cleaning during a stay: never on the day of arrival or departure", () => {
  assert.deepEqual(days(1), ["02", "03", "04"]);
  assert.deepEqual(days(2), ["03"]);
  assert.deepEqual(days(3), ["04"]);
  assert.deepEqual(days(null), []);
});
