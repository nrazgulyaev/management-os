import { test } from "node:test";
import assert from "node:assert/strict";
import { demoDays, preferredTimeText } from "../src/lib/os-site/demo-times";

test("demoDays: working days only, counted from the Bali date", () => {
  // Thursday 23:00 UTC is already Friday in Bali.
  const days = demoDays(new Date("2026-12-31T23:00:00Z"), 3);
  assert.deepEqual(days, [
    { value: "2027-01-04", label: "Mon 4 Jan" },
    { value: "2027-01-05", label: "Tue 5 Jan" },
    { value: "2027-01-06", label: "Wed 6 Jan" },
  ]);
});

test("preferredTimeText: known hours and real dates only", () => {
  assert.equal(preferredTimeText("2027-01-04", "10:00–12:00"), "Mon 4 Jan 2027, 10:00–12:00 Bali time");
  assert.equal(preferredTimeText("2027-01-04", "03:00"), "Mon 4 Jan 2027, any time");
  assert.equal(preferredTimeText("2027-99-99", undefined), undefined);
  assert.equal(preferredTimeText(undefined, undefined), undefined);
});
