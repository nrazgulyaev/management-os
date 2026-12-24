import test from "node:test";
import assert from "node:assert/strict";
import { buildWeek, occupancyPct, shortGuest, type WeekStay } from "../src/features/front-office/week-pure";
import { dayCard } from "../src/features/front-office/day-cards";
import type { Desk } from "../src/features/front-office/desk";

const stay = (o: Partial<WeekStay>): WeekStay => ({
  id: "b", villaId: "v1", villa: "V1", guest: "Emma Stone", checkIn: "2026-12-25", checkOut: "2026-12-27", status: "confirmed", ...o,
});

test("week: a stay fills its nights, not the day of leaving", () => {
  const w = buildWeek([stay({})], 4, "2026-12-25");
  assert.equal(w.days.length, 7);
  assert.deepEqual(w.days.slice(0, 3).map((d) => d.occupied), [1, 1, 0]);
  assert.equal(w.days[0].arrivals, 1);
  assert.equal(w.days[2].departures, 1);
  assert.equal(occupancyPct(1, 4), 25);
  assert.equal(occupancyPct(3, 0), 0);
});

test("week: an unconfirmed booking arrives but is not a sold night", () => {
  const [day] = buildWeek([stay({ status: "tentative" })], 1, "2026-12-25").days;
  assert.equal(day.occupied, 0);
  assert.equal(day.arriving[0].confirmed, false);
});

test("week: two bookings on one villa count as one villa, and a same-day change is marked", () => {
  const w = buildWeek([stay({ id: "a", checkIn: "2026-12-20", checkOut: "2026-12-25" }), stay({}), stay({ id: "c" })], 2, "2026-12-25");
  assert.equal(w.days[0].occupied, 1);
  assert.equal(w.days[0].leaving[0].sameDay, true);
  assert.equal(w.days[0].arriving[0].sameDay, true);
});

test("week: guest names are shortened", () => {
  assert.equal(shortGuest("Emma Rose Stone"), "Emma S.");
  assert.equal(shortGuest(" "), "Guest");
});

test("day cards: the parts add up to the total", () => {
  const desk = {
    today: "2026-12-25",
    arrivals: { failed: false, rows: [{ notReady: true, inHouse: false }, { notReady: false, inHouse: false }, { notReady: false, inHouse: true }] },
    departures: { failed: false, rows: [{ overdue: true, bookingStatus: "checked_in" }, { overdue: false, bookingStatus: "checked_out" }] },
    cleaning: { failed: false, underArrivals: 1, rows: [{ arrivalToday: true }, { arrivalToday: false }] },
    guests: { failed: false, rows: [{ slaAgeMs: 5 * 3_600_000 }, { slaAgeMs: 60_000 }] },
    channels: { failed: false, rows: [{ severity: "critical" }, { severity: "low" }] },
    conflicts: { failed: false, platform: [{}], calendar: [{}] },
    payments: { failed: false, rows: [{}] },
    unpaid: { failed: false, rows: [{ fingerprint: "b|2026-12-20" }, { fingerprint: "b|2026-12-25" }, { fingerprint: "b|2026-12-28" }] },
  } as unknown as Desk;
  for (const id of ["arrivals", "departures", "cleaning", "guests", "channels", "conflicts", "payments", "unpaid"] as const) {
    const c = dayCard(id, desk);
    assert.ok(c.total > 0, id);
    assert.equal(c.parts.reduce((n, p) => n + p.n, 0), c.total, id);
  }
});
