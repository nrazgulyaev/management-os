import test from "node:test";
import assert from "node:assert/strict";
import {
  addDaysIso,
  baliDate,
  findOccupancyConflicts,
  turnoverBufferNights,
  villaNights,
  type OccupancyFacts,
} from "../src/features/availability/villa-availability";

const SAME_DAY = { checkoutTime: "11:00", checkinTime: "14:00", minTurnoverMinutes: 180 };
const BASE = "2027-01-01";
const NOW = new Date("2027-01-01T04:00:00Z");
const day = (n: number) => addDaysIso(BASE, n);

function facts(over: Partial<OccupancyFacts> = {}): OccupancyFacts {
  return { bookings: [], holds: [], blocks: [], ownerStays: [], closedDates: [], turnover: SAME_DAY, ...over };
}
const free = (f: OccupancyFacts, saleChannel?: string, from = 0, to = 12) =>
  villaNights(f, day(from), day(to), { now: NOW, saleChannel })
    .filter((n) => n.available)
    .map((n) => n.date);
const booking = (from: number, to: number, status = "confirmed", id = `b${from}-${to}`) => ({
  id, checkIn: day(from), checkOut: day(to), status,
});

/** Same seed, same 1,000 cases: a failure can be repeated. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("1,000 random calendars: no occupied night is ever offered as free, no free night is lost", () => {
  const rnd = random(20270101);
  const int = (n: number) => Math.floor(rnd() * n);
  const pick = <T,>(xs: readonly T[]) => xs[int(xs.length)];
  const DAYS = 60;
  let occupiedSeen = 0;

  for (let c = 0; c < 1000; c++) {
    // The oracle: a plain array of nights, marked one by one from the raw facts.
    const taken = new Array<boolean>(DAYS).fill(false);
    const mark = (a: number, b: number, on: boolean) => {
      for (let i = Math.max(0, a); on && i < Math.min(DAYS, b); i++) taken[i] = true;
    };
    const f = {
      bookings: [] as ReturnType<typeof booking>[],
      holds: [] as OccupancyFacts["holds"][number][],
      blocks: [] as OccupancyFacts["blocks"][number][],
      ownerStays: [] as OccupancyFacts["ownerStays"][number][],
      closedDates: [] as OccupancyFacts["closedDates"][number][],
    };
    for (let i = int(5); i > 0; i--) {
      const a = int(DAYS + 10) - 5, b = a + 1 + int(9);
      const status = pick(["confirmed", "checked_in", "checked_out", "tentative", "cancelled", "no_show"]);
      f.bookings.push(booking(a, b, status, `b${i}`));
      mark(a, b, status !== "cancelled" && status !== "no_show");
    }
    for (let i = int(3); i > 0; i--) {
      const a = int(DAYS), b = a + 1 + int(5), live = rnd() < 0.5;
      f.holds.push({
        id: `h${i}`, checkIn: day(a), checkOut: day(b), status: "active",
        expiresAt: new Date(NOW.getTime() + (live ? 1 : -1) * 600_000),
      });
      mark(a, b, live);
    }
    for (let i = int(3); i > 0; i--) {
      const a = int(DAYS), b = a + 1 + int(5), live = rnd() < 0.7;
      f.blocks.push({
        id: `k${i}`, blockType: pick(["maintenance_block", "out_of_order", "internal_hold", "deep_cleaning"]),
        status: live ? "active" : "cancelled",
        startsAt: `${day(a)}T00:00:00.000Z`, endsAt: `${day(b)}T00:00:00.000Z`,
      });
      mark(a, b, live);
    }
    for (let i = int(2); i > 0; i--) {
      const a = int(DAYS), b = a + 1 + int(5), status = pick(["approved", "rejected"]);
      f.ownerStays.push({ id: `o${i}`, requestedStart: day(a), requestedEnd: day(b), status });
      mark(a, b, status === "approved");
    }
    for (let i = int(2); i > 0; i--) {
      const a = int(DAYS), b = a + int(5), channelKey = pick([null, "airbnb", "agoda"]);
      f.closedDates.push({ startsOn: day(a), endsOn: day(b), channelKey });
      mark(a, b + 1, channelKey !== "agoda");
    }

    const nights = villaNights(facts(f), day(0), day(DAYS), { now: NOW, saleChannel: "airbnb" });
    assert.equal(nights.length, DAYS);
    nights.forEach((n, i) => {
      assert.equal(n.date, day(i));
      assert.equal(n.available, !taken[i], `case ${c}, ${n.date}: ${JSON.stringify(f)}`);
      if (taken[i]) occupiedSeen++;
    });
  }
  assert.ok(occupiedSeen > 5000, "the cases must really contain occupied nights");
});

test("the check-out day is free for the next guest", () => {
  const f = facts({ bookings: [booking(2, 5)] });
  assert.deepEqual(free(f, undefined, 0, 7), [0, 1, 5, 6].map(day));
  assert.equal(findOccupancyConflicts(f, day(5), day(7), { now: NOW }).length, 0);
  assert.equal(findOccupancyConflicts(f, day(4), day(7), { now: NOW }).length, 1);
  assert.equal(findOccupancyConflicts(f, day(4), day(7), { now: NOW, exclude: { bookingId: "b2-5" } }).length, 0);
});

test("cleaning that does not fit on the same day keeps a night empty on both sides", () => {
  assert.equal(turnoverBufferNights(SAME_DAY), 0);
  assert.equal(turnoverBufferNights({ ...SAME_DAY, minTurnoverMinutes: 181 }), 1);
  const f = facts({ bookings: [booking(3, 5)], turnover: { ...SAME_DAY, minTurnoverMinutes: 600 } });
  assert.deepEqual(free(f, undefined, 0, 8), [0, 1, 6, 7].map(day));
});

test("a block of a few hours takes the Bali date it falls on", () => {
  // 20:00 UTC on the 3rd is 04:00 on the 4th in Bali.
  const f = facts({
    blocks: [{
      id: "k", blockType: "maintenance_block", status: "active",
      startsAt: `${day(3)}T20:00:00.000Z`, endsAt: `${day(3)}T22:00:00.000Z`,
    }],
  });
  assert.deepEqual(free(f, undefined, 2, 6), [2, 3, 5].map(day));
});

test("dates closed for sale stop a channel, not a person booking by hand", () => {
  const f = facts({ closedDates: [{ startsOn: day(1), endsOn: day(2), channelKey: null }] });
  assert.deepEqual(free(f, "airbnb", 0, 4), [0, 3].map(day));
  assert.equal(free(f, undefined, 0, 4).length, 4);
});

test("today is the date in Bali", () => {
  assert.equal(baliDate(new Date("2027-01-01T15:59:59Z")), "2027-01-01");
  assert.equal(baliDate(new Date("2027-01-01T16:00:00Z")), "2027-01-02");
});
