import { test } from "node:test";
import assert from "node:assert/strict";
import { extendedTrialEnd, MAX_TRIAL_EXTENSION_DAYS } from "../src/lib/subscription-os/trial-extension-pure";

const now = new Date("2026-12-10T00:00:00Z");

test("a lapsed trial is extended from today", () => {
  assert.equal(
    extendedTrialEnd(new Date("2026-06-26T00:00:00Z"), 365, now).toISOString(),
    "2027-12-10T00:00:00.000Z",
  );
});

test("a running trial is extended from its current end", () => {
  assert.equal(
    extendedTrialEnd(new Date("2026-12-18T00:00:00Z"), 14, now).toISOString(),
    "2027-01-01T00:00:00.000Z",
  );
});

test("a trial with no end date counts from today; cap is one year", () => {
  assert.equal(extendedTrialEnd(null, 1, now).toISOString(), "2026-12-11T00:00:00.000Z");
  assert.equal(MAX_TRIAL_EXTENSION_DAYS, 365);
});
