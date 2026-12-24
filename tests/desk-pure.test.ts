import test from "node:test";
import assert from "node:assert/strict";
import { cleaningState, orderSections } from "../src/features/front-office/desk-pure";

const base = { readiness: null, turnoverStatus: null, openTask: false, taskDone: false, departureToday: false };

test("cleaning state: either record saying done counts; open work and a missing plan do not", () => {
  assert.equal(cleaningState(base), "none");
  assert.equal(cleaningState({ ...base, openTask: true }), "pending");
  assert.equal(cleaningState({ ...base, openTask: true, turnoverStatus: "done" }), "clean");
  assert.equal(cleaningState({ ...base, turnoverStatus: "todo", taskDone: true }), "clean");
  assert.equal(cleaningState({ ...base, turnoverStatus: "inspection" }), "pending");
  assert.equal(cleaningState({ ...base, departureToday: true }), "not_planned");
  assert.equal(cleaningState({ ...base, readiness: "dirty" }), "flagged");
  assert.equal(cleaningState({ ...base, readiness: "dirty", taskDone: true }), "clean");
  assert.equal(cleaningState({ ...base, readiness: "out_of_order", turnoverStatus: "done" }), "blocked");
});

test("sections: urgent, then failed, then with work, then empty", () => {
  const s = (id: string, urgent: boolean, failed: boolean, todo: number) => ({ id, urgent, failed, todo });
  assert.deepEqual(
    orderSections([s("empty", false, false, 0), s("work", false, false, 2), s("failed", false, true, 0), s("urgent", true, false, 1)]).map((x) => x.id),
    ["urgent", "failed", "work", "empty"],
  );
});
