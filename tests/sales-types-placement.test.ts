import { test } from "node:test";
import assert from "node:assert/strict";
import { placeStay, sellableNights, type TypeCalendar, type TypeVilla } from "../src/features/sales-types/placement";

const T = "2027-03-01";
const d = (n: number) => new Date(Date.parse(`${T}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const villa = (id: string, movable: Array<[string, number, number]> = [], fixed: Array<[number, number]> = [], closed: Array<[number, number]> = []): TypeVilla => ({
  id,
  movable: movable.map(([i, from, to]) => ({ id: i, from: d(from), to: d(to) })),
  fixed: fixed.map(([from, to]) => ({ from: d(from), to: d(to), stay: true })),
  closed: closed.map(([from, to]) => ({ from: d(from), to: d(to) })),
});
const cal = (villas: TypeVilla[], buffer = 0): TypeCalendar => ({ villas, buffer, today: T });
const stay = (from: number, to: number) => ({ from: d(from), to: d(to) });
const units = (c: TypeCalendar, n: number) => sellableNights(c, stay(0, n)).map((x) => x.units).join("");

test("the stay goes where it fits tightest between its neighbours", () => {
  // S1 is empty, S2 has a gap of 3 nights, S3 a gap of 6.
  const c = cal([villa("S1"), villa("S2", [], [[5, 10], [13, 20]]), villa("S3", [], [[4, 10], [16, 20]])]);
  assert.equal(placeStay(c, stay(10, 13))!.villaId, "S2");
  assert.equal(placeStay(c, stay(10, 16))!.villaId, "S3");
});

test("equal gaps: the villa with fewer nights taken", () => {
  const c = cal([villa("S1", [], [[5, 10], [40, 60]]), villa("S2", [], [[8, 10], [40, 45]])]);
  assert.equal(placeStay(c, stay(10, 13))!.villaId, "S2");
});

test("nothing moves while some villa is free for the whole stay", () => {
  assert.deepEqual(placeStay(cal([villa("P1", [["a", 10, 13]]), villa("P2", [["b", 14, 16]])]), stay(13, 16)), { villaId: "P1", moves: [] });
  assert.deepEqual(placeStay(cal([villa("P1", [["a", 10, 12]]), villa("P2", [["b", 14, 16]])]), stay(8, 14)), { villaId: "P2", moves: [] });
});

test("two short stays in two villas are put into one, the long guest gets the other", () => {
  const c = cal([villa("P1", [["a", 10, 12]]), villa("P2", [["b", 12, 14]])]);
  assert.equal(units(c, 16).slice(10, 14), "1111");
  const p = placeStay(c, stay(10, 14))!;
  assert.equal(p.moves.length, 1);
  assert.equal(p.moves[0].fromVillaId, p.villaId);
});

test("guests in a villa, owners and bookings of one villa never move", () => {
  const c = cal([villa("P1", [], [[10, 12]]), villa("P2", [], [[12, 14]])]);
  assert.equal(placeStay(c, stay(10, 14)), null);
  // The night that makes the impossible stay possible to buy is closed, the rest stays open.
  const u = sellableNights(c, stay(8, 16));
  assert.equal(u.map((x) => x.units).join(""), "22110122");
});

test("no sellable stay is without a villa, and the calendars around it stay open", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let closedNights = 0;
  let nightsInAll = 0;
  for (let round = 0; round < 150; round++) {
    const buffer = round % 5 === 0 ? 1 : 0;
    const villas: TypeVilla[] = [];
    for (let v = 0; v < 2 + rnd(3); v++) {
      const movable: Array<[string, number, number]> = [];
      const fixed: Array<[number, number]> = [];
      let at = rnd(4);
      while (at < 30) {
        const len = 1 + rnd(6);
        if (rnd(3) === 0) fixed.push([at, at + len]);
        else movable.push([`${v}-${at}`, at, at + len]);
        at += len + buffer + rnd(5);
      }
      villas.push(villa(`v${v}`, movable, fixed));
    }
    const c = cal(villas, buffer);
    const sold = sellableNights(c, stay(0, 34)).map((x) => x.units);
    nightsInAll += sold.length;
    for (let n = 0; n < 34; n++) if (sold[n] === 0 && placeStay(c, stay(n, n + 1))?.moves.length === 0) closedNights++;
    for (let from = 0; from < 34; from++) {
      for (let to = from + 1; to <= 34 && sold[to - 1] > 0; to++) {
        const p = placeStay(c, stay(from, to));
        assert.ok(p, `round ${round}: nights ${from} to ${to} are for sale but fit nowhere`);
        checkWrites(c, p, from, to);
      }
    }
  }
  assert.ok(closedNights / nightsInAll < 0.15, `closed ${closedNights} of ${nightsInAll} nights`);
});

/** Write the moves one by one, as the database will see them. */
function checkWrites(c: TypeCalendar, p: { villaId: string; moves: Array<{ id: string; fromVillaId: string; toVillaId: string }> }, from: number, to: number) {
  const now = new Map(c.villas.map((v) => [v.id, [...v.fixed.map((f) => ({ ...f, id: "" })), ...v.movable]]));
  const put = (villaId: string, s: { id: string; from: string; to: string }) => {
    for (const o of now.get(villaId)!) assert.ok(!(o.from < s.to && s.from < o.to), "two stays in one villa");
    now.get(villaId)!.push(s);
  };
  for (const m of p.moves) {
    const list = now.get(m.fromVillaId)!;
    const s = list.find((x) => x.id === m.id)!;
    list.splice(list.indexOf(s), 1);
    put(m.toVillaId, s);
  }
  put(p.villaId, { id: "new", from: d(from), to: d(to) });
}

test("cleaning that needs an empty night is kept", () => {
  const c = cal([villa("S1", [], [[5, 10]])], 1);
  assert.equal(placeStay(c, stay(10, 12)), null);
  assert.equal(placeStay(c, stay(11, 12))!.villaId, "S1");
  assert.equal(units(c, 13), "1111000000011");
});

test("a villa closed by hand is not offered, but a guest who has booked still gets it", () => {
  const c = cal([villa("S1", [], [[0, 30]]), villa("S2", [], [], [[5, 8]])]);
  assert.equal(units(c, 10), "1111100011");
  assert.equal(placeStay(c, stay(5, 7))!.villaId, "S2");
});

test("a changed stay keeps its villa when it can", () => {
  const c = cal([villa("S1"), villa("S2", [], [[10, 20]])]);
  assert.equal(placeStay(c, { ...stay(5, 9), current: { villaId: "S1", ...stay(5, 8) } })!.villaId, "S1");
  assert.equal(placeStay(c, { ...stay(5, 12), current: { villaId: "S2", ...stay(5, 10) } })!.villaId, "S1");
});

test("a booking that waits for a person takes one villa out of the count", () => {
  const c = cal([villa("S1"), villa("S2")]);
  assert.equal(sellableNights(c, stay(0, 4), [stay(1, 3)]).map((x) => x.units).join(""), "2112");
});

test("a year and a half of a busy complex is worked out quickly", () => {
  const villas = Array.from({ length: 8 }, (_, v) => {
    const movable: Array<[string, number, number]> = [];
    for (let at = v; at < 500; at += 4 + ((v * 7 + at) % 5)) movable.push([`${v}-${at}`, at, at + 3]);
    return villa(`v${v}`, movable);
  });
  const t = Date.now();
  sellableNights(cal(villas), stay(0, 500));
  assert.ok(Date.now() - t < 3_000, `${Date.now() - t} ms`);
});
