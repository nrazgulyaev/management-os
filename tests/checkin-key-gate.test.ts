import { test } from "node:test";
import assert from "node:assert/strict";
import { adultsWithoutId, arrivalClock, keyState } from "../src/features/checkins/key-gate";

const base = { status: "code_issued", bookingStatus: "confirmed", checkIn: "2026-12-25", checkOut: "2026-12-28", today: "2026-12-25", readiness: "ready" } as const;
const why = (over: Partial<Parameters<typeof keyState>[0]>) => {
  const s = keyState({ ...base, ...over });
  return s.open ? "open" : s.why;
};

test("the door code opens on the arrival day, once approved and once the villa is ready", () => {
  assert.equal(why({}), "open");
  assert.equal(why({ readiness: null }), "open", "nobody tracks this villa");
  assert.equal(why({ today: "2026-12-24" }), "before_day");
  assert.equal(why({ readiness: "cleaning" }), "villa_not_ready");
  assert.equal(why({ status: "submitted" }), "in_review");
  assert.equal(why({ status: "not_started" }), "not_submitted");
});

test("a guest who is inside keeps the code until the last day", () => {
  assert.equal(why({ bookingStatus: "checked_in", readiness: "occupied" }), "open");
  assert.equal(why({ bookingStatus: "checked_in", today: "2026-12-28" }), "open");
  assert.equal(why({ bookingStatus: "checked_in", today: "2026-12-29" }), "ended");
  assert.equal(why({ bookingStatus: "checked_out" }), "ended");
  assert.equal(why({ bookingStatus: "cancelled" }), "ended");
});

test("every adult needs a document; the desk scan covers the first one", () => {
  assert.deepEqual(adultsWithoutId(3, [1], false), [0, 2]);
  assert.deepEqual(adultsWithoutId(3, [1], true), [2]);
  assert.deepEqual(adultsWithoutId(0, [], false), [0]);
});

test("the arrival time is a real clock time or nothing", () => {
  assert.equal(arrivalClock("18:30"), "18:30");
  assert.equal(arrivalClock("24:00"), null);
  assert.equal(arrivalClock("evening"), null);
  assert.equal(arrivalClock(undefined), null);
});
