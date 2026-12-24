process.env.TZ = "UTC";
import { test } from "node:test";
import assert from "node:assert/strict";
import { automationDue } from "../src/features/booking-automation/due";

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
