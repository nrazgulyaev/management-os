process.env.TZ = "UTC";
import { test } from "node:test";
import assert from "node:assert/strict";
import { clockAfter } from "../src/components/integrations/words";
import { automationDue, ruleAnchor } from "../src/features/booking-automation/due";
import { offsetMinutes, offsetParts, taskRuleFormSchema } from "../src/features/booking-automation/schema";

const booking = { checkIn: "2027-03-01", checkOut: "2027-03-04" };
const times = { checkIn: "14:00:00", checkOut: "11:00" };

test("cleaning is due after the Bali check-out time, whatever the server's clock", () => {
  const r = automationDue(booking, { taskCategory: "housekeeping", triggerEvent: "booking_created", dueOffsetMinutes: 60 }, times);
  assert.equal(r.day, "2027-03-04");
  // 12:00 in Bali is 04:00 UTC.
  assert.equal(r.dueAt.toISOString(), "2027-03-04T04:00:00.000Z");
});

test("the arrival inspection is due before the check-in time, on the arrival day", () => {
  const r = automationDue(booking, { taskCategory: "inspection", triggerEvent: "booking_created", dueOffsetMinutes: -180 }, times);
  assert.equal(r.day, "2027-03-01");
  assert.equal(r.dueAt.toISOString(), "2027-03-01T03:00:00.000Z");
});

test("a rule can count from either end of the stay, and the task lands on the day it is due", () => {
  const water = automationDue(booking, { taskCategory: "concierge", triggerEvent: "checkin_due", dueOffsetMinutes: -1440 }, times);
  assert.equal(water.day, "2027-02-28");
  const check = automationDue(booking, { taskCategory: "inspection", triggerEvent: "checkout_due", dueOffsetMinutes: 1440 }, times);
  assert.equal(check.day, "2027-03-05");
  assert.equal(ruleAnchor({ taskCategory: "inspection", triggerEvent: "booking_created" }), "check-in");
});

const form = { name: "Pool check", kind: "maintenance", anchor: "check-in", side: "before", amount: "2", unit: "days", priority: "normal", place: "", checklistKey: "", assignedTo: "" } as const;

test("the form of a rule refuses what cannot work", () => {
  const ok = (v: object) => taskRuleFormSchema.safeParse({ ...form, ...v }).success;
  assert.ok(ok({}));
  assert.ok(ok({ kind: "housekeeping" }));
  assert.ok(!ok({ name: " " }));
  assert.ok(!ok({ name: "Pool {villa}" }));
  assert.ok(!ok({ amount: "" }));
  assert.ok(!ok({ amount: "31" }));
  assert.ok(!ok({ place: "v:other" }));
  assert.ok(!ok({ kind: "housekeeping", anchor: "check-out" }));
});

test("the time of a rule survives the way into the form and back", () => {
  for (const m of [0, 60, -180, 90, -1440, 2880, -45]) {
    const p = offsetParts(m);
    assert.equal(offsetMinutes({ ...p, amount: Number(p.amount) }), m);
  }
  assert.deepEqual(offsetParts(-2880), { side: "before", amount: "2", unit: "days" });
});

test("the example under the form names the hour and the day", () => {
  assert.equal(clockAfter("11:00", 60), "at 12:00 the same day");
  assert.equal(clockAfter("14:00", -1440), "at 14:00 the day before");
  assert.equal(clockAfter("23:30", 60), "at 00:30 the next day");
  assert.equal(clockAfter("14:00", -2880), "at 14:00, 2 days earlier");
});
