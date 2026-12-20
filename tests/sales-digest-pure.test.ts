import { test } from "node:test";
import assert from "node:assert/strict";
import { digestBody, digestTitle, digestTotal } from "../src/lib/development/sales/my-day-pure";

const zero = { lead_waiting: 0, replied: 0, task: 0, offer_viewed: 0, deal_deadline: 0, hold_expiring: 0 };

test("digestTotal sums kinds", () => {
  assert.equal(digestTotal(zero), 0);
  assert.equal(digestTotal({ ...zero, task: 2, replied: 1 }), 3);
});
test("digestBody lists only non-zero kinds", () => {
  assert.equal(digestBody(zero), "");
  const b = digestBody({ ...zero, lead_waiting: 2, hold_expiring: 1 });
  assert.match(b, /2 new leads waiting for a reply/);
  assert.match(b, /1 unit holds/);
  assert.doesNotMatch(b, /tasks/);
});
test("digestTitle pluralises", () => {
  assert.equal(digestTitle(1), "Your sales day: 1 open item");
  assert.equal(digestTitle(3), "Your sales day: 3 open items");
});
