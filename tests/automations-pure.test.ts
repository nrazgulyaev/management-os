import { test } from "node:test";
import assert from "node:assert/strict";
import { dueAt, eventAt, givesAccess, isTooLate, matchesConditions, renderText, type BookingFacts } from "../src/features/guest-journey/rules-pure";

const b: BookingFacts = {
  id: "b", code: "HM1", status: "confirmed", checkIn: "2027-01-01", checkOut: "2027-01-04", nights: 3,
  villaId: "v", villaName: "Sea", villaCoordinates: null, checkInTime: null, checkOutTime: null, channelKey: "airbnb",
  guestId: "g", guestName: "Ann Lee", language: "en", vip: false, returning: false,
  createdAt: new Date("2026-12-01T00:00:00Z"), cancelledAt: null, arrivedAt: null, leftAt: null, cleanedAt: null, reviewAt: null, threadId: null,
};
const iso = (d: Date | null) => d?.toISOString() ?? null;

test("stay times are Bali time, with 14:00 and 11:00 when nothing is stored", () => {
  assert.equal(iso(eventAt("check_in", b)), "2027-01-01T06:00:00.000Z");
  assert.equal(iso(eventAt("check_out", b)), "2027-01-04T03:00:00.000Z");
  assert.equal(iso(eventAt("check_in", { ...b, checkInTime: "15:30" })), "2027-01-01T07:30:00.000Z");
});

test("delays cross midnight and the new year on the Bali calendar", () => {
  const at = eventAt("check_in", b)!;
  assert.equal(iso(dueAt("check_in", { kind: "clock", days: -1, time: "10:00" }, at, b)), "2026-12-31T02:00:00.000Z");
  // 00:30 in Bali is still the day before in UTC.
  assert.equal(iso(dueAt("check_in", { kind: "clock", days: 0, time: "00:30" }, at, b)), "2026-12-31T16:30:00.000Z");
  assert.equal(iso(dueAt("check_in", { kind: "offset", minutes: -15 * 60 }, at, b)), "2026-12-31T15:00:00.000Z");
  // A review that came at 23:30 UTC is already the next day in Bali.
  const review = new Date("2027-01-05T23:30:00Z");
  assert.equal(iso(dueAt("review_received", { kind: "clock", days: 1, time: "09:00" }, review, b)), "2027-01-07T01:00:00.000Z");
  assert.equal(iso(dueAt("review_received", { kind: "clock", days: 0, time: "07:00" }, review, b)), iso(review));
});

test("a booking made after the planned time is served when it is made", () => {
  const late = { ...b, createdAt: new Date("2026-12-31T12:00:00Z") };
  assert.equal(iso(dueAt("check_in", { kind: "clock", days: -1, time: "10:00" }, eventAt("check_in", late)!, late)), "2026-12-31T12:00:00.000Z");
});

test("events follow the booking's state", () => {
  assert.equal(eventAt("check_in", { ...b, status: "cancelled" }), null);
  assert.equal(eventAt("booking_cancelled", b), null);
  assert.ok(eventAt("booking_cancelled", { ...b, status: "cancelled", cancelledAt: new Date("2026-12-20T00:00:00Z") }));
  assert.equal(eventAt("booking_cancelled", { ...b, status: "cancelled", cancelledAt: new Date("2027-02-01T00:00:00Z") }), null);
  assert.equal(eventAt("booking_created", { ...b, createdAt: new Date("2027-02-01T00:00:00Z") }), null);
  assert.equal(iso(eventAt("guest_arrived", { ...b, arrivedAt: new Date("2026-12-28T00:00:00Z") })), "2027-01-01T06:00:00.000Z");
});

test("conditions, lateness, text", () => {
  assert.equal(matchesConditions({}, b), true);
  assert.equal(matchesConditions({ minNights: 4 }, b), false);
  assert.equal(matchesConditions({ channels: ["airbnb"], guest: "new", languages: ["en"] }, b), true);
  assert.equal(matchesConditions({ guest: "vip" }, b), false);
  const due = new Date("2027-01-01T00:00:00Z");
  assert.equal(isTooLate("send_message", due, new Date("2027-01-01T02:59:00Z")), false);
  assert.equal(isTooLate("send_message", due, new Date("2027-01-01T03:01:00Z")), true);
  assert.equal(isTooLate("create_task", due, new Date("2027-01-01T03:01:00Z")), false);
  assert.deepEqual(renderText("Hi {guest_first_name} and {{ villa_name }}", { guest_first_name: "Ann", villa_name: "Sea" }), { ok: true, text: "Hi Ann and Sea" });
  assert.equal(renderText("At {check_in_time}", { check_in_time: null }).ok, false);
  assert.equal(renderText("{wifi_password}", {}).ok, false);
  for (const t of ["The Wi-Fi password is x", "Door code 4821", "Kode pintu: 1", "Код от двери 1"]) assert.equal(givesAccess(t), true, t);
  for (const t of ["Your booking code is HM1", "Please leave the keys on the table", "Check-in from 15:00"]) assert.equal(givesAccess(t), false, t);
});
