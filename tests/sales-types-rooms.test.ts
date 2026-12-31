import test from "node:test";
import assert from "node:assert/strict";
import { isPartOf, share, splitBooking } from "../src/lib/channel-manager/delivery/rooms";
import type { ChannelReservationData } from "../src/lib/channel-manager/types";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const whole = {
  externalReservationId: "HM1",
  externalStatus: "new",
  guest: { firstName: "Ann", lastName: "Lee" },
  checkIn: d("2027-02-01"),
  checkOut: d("2027-02-05"),
  adults: 4,
  totalAmountMinor: 100_001n,
  commissionMinor: 15_000n,
  currency: "USD",
} as unknown as ChannelReservationData;
const room = (connectionId: string, over: object = {}) => ({ roomTypeId: "r", connectionId, from: null, to: null, amountMinor: null, adults: null, children: null, ...over });

test("money is cut without losing a unit", () => {
  assert.deepEqual(share(100n, [1n, 1n, 1n]), [33n, 33n, 34n]);
  assert.deepEqual(share(100n, [0n, 0n]), [50n, 50n]);
  assert.equal(share(100_001n, [3n, 7n, 11n]).reduce((a, b) => a + b, 0n), 100_001n);
});

test("one room keeps the platform's number and the whole price", () => {
  const { parts, dropped } = splitBooking(whole, [room("c1")], []);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].reservation.externalReservationId, "HM1");
  assert.equal(parts[0].reservation.totalAmountMinor, 100_001n);
  assert.equal(parts[0].reservation.adults, 4);
  assert.deepEqual(dropped, []);
});

test("two rooms become two bookings that add up", () => {
  const { parts } = splitBooking(whole, [room("c1", { adults: 1 }), room("c1", { from: "2027-02-01", to: "2027-02-03" })], []);
  assert.deepEqual(parts.map((p) => p.reservation.externalReservationId), ["HM1", "HM1_2"]);
  assert.equal(parts.reduce((s, p) => s + p.reservation.totalAmountMinor, 0n), 100_001n);
  assert.equal(parts.reduce((s, p) => s + (p.reservation.commissionMinor ?? 0n), 0n), 15_000n);
  assert.equal(parts[1].reservation.checkOut.toISOString().slice(0, 10), "2027-02-03");
  assert.deepEqual(parts.map((p) => p.reservation.adults), [1, 4]);
});

test("a room taken out of the booking is dropped, the others keep their numbers", () => {
  const known = [
    { id: "HM1", connectionId: "c1", from: "2027-02-01", to: "2027-02-05" },
    { id: "HM1_2", connectionId: "c1", from: "2027-02-01", to: "2027-02-03" },
  ];
  const { parts, dropped } = splitBooking(whole, [room("c1", { from: "2027-02-01", to: "2027-02-03" })], known);
  assert.deepEqual(parts.map((p) => p.reservation.externalReservationId), ["HM1_2"]);
  assert.deepEqual(dropped.map((k) => k.id), ["HM1"]);
});

test("a room added later never takes a number that was used", () => {
  const known = [{ id: "HM1_2", connectionId: "c1", from: "2027-02-01", to: "2027-02-05" }];
  const { parts } = splitBooking(whole, [room("c1"), room("c1"), room("c2")], known);
  assert.equal(new Set(parts.map((p) => p.reservation.externalReservationId)).size, 3);
  assert.equal(parts[0].reservation.externalReservationId, "HM1_2");
});

test("parts are told from other bookings with a similar number", () => {
  assert.ok(isPartOf("HM1", "HM1") && isPartOf("HM1", "HM1_2"));
  assert.ok(!isPartOf("HM1", "HM12") && !isPartOf("HM1", "HM1_x"));
});
