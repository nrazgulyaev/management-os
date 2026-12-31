import assert from "node:assert/strict";
import { test } from "node:test";
import { BoardStore, dropTarget, filterVillas, matches, NO_FILTERS, rectangle, shortPrice, stayOn, staysByVilla } from "../src/components/calendar/board-math";
import type { BoardData, BoardStay, BoardVilla } from "../src/features/calendar/board-types";

const villa = (id: string, bedrooms: number, projectId = "p"): BoardVilla => ({ id, code: id, name: `Villa ${id}`, projectId, project: projectId, bedrooms, currency: "USD", liveOn: [] });
const stay = (id: string, villaId: string, from: string, to: string, more: Partial<BoardStay> = {}) =>
  ({ id, kind: "booking", villaId, from, to, label: id, status: "confirmed", channelKey: null, channelName: null, code: null, ...more }) as BoardStay;
const villas = [villa("A1", 1), villa("A2", 2), villa("B1", 5, "q")];

test("prices fit in a cell and nothing is shown as zero when there is no price", () => {
  assert.deepEqual([null, 45000, 1250000, 250000000, 1234567800].map(shortPrice), ["–", "450", "12.5K", "2.5M", "12.35M"]);
});

test("a rectangle is the same whichever corner one starts from", () => {
  const a = { row: 2, date: "2027-01-05" };
  const b = { row: 1, date: "2027-01-03" };
  assert.deepEqual(rectangle(villas, a, b), { villaIds: ["A2", "B1"], from: "2027-01-03", to: "2027-01-06" });
  assert.deepEqual(rectangle(villas, b, a), rectangle(villas, a, b));
});

test("dragging moves both dates; stretching moves the check-out and keeps one night", () => {
  const s = stay("x", "A1", "2027-02-27", "2027-03-02");
  assert.deepEqual(dropTarget(s, "move", 2, "A2"), { villaId: "A2", checkIn: "2027-03-01", checkOut: "2027-03-04" });
  assert.deepEqual(dropTarget(s, "checkout", -9, "A2"), { villaId: "A1", checkIn: "2027-02-27", checkOut: "2027-02-28" });
});

test("filters: complex, bedrooms, status, free on dates and name", () => {
  const stays = [stay("x", "A2", "2027-01-01", "2027-01-04", { status: "tentative", channelKey: "airbnb" })];
  const ids = (f: object, free: Set<string> | null = null) => filterVillas(villas, stays, { ...NO_FILTERS, ...f }, free).map((v) => v.id);
  assert.deepEqual(ids({}), ["A1", "A2", "B1"]);
  assert.deepEqual(ids({ project: "q" }), ["B1"]);
  assert.deepEqual(ids({ bedrooms: "4" }), ["B1"]);
  assert.deepEqual(ids({ status: "tentative" }), ["A2"]);
  assert.deepEqual(ids({ text: "villa a" }, new Set(["A1", "B1"])), ["A1"]);
  assert.equal(matches(stays[0], { ...NO_FILTERS, channel: "agoda" }), false);
  assert.equal(matches(stays[0], { ...NO_FILTERS, channel: "airbnb" }), true);
});

test("pieces join: a stay across two pieces is there once, each night comes from its piece", () => {
  const s = stay("x", "A1", "2027-01-02", "2027-01-04");
  const part = (from: string, to: string, price: number[]): BoardData =>
    ({ from, to, today: from, villas, stays: [s], pools: [{ id: "p", name: "Pool", villaIds: ["A1"], nights: price.map((x) => ({ of: 2, free: x > 20 ? ["A1"] : [] })) }], reasons: ["base"], nights: { A1: { price, minStay: price.map(() => 2), flags: price.map(() => 0), why: price.map(() => 0) } } }) as BoardData;
  const store = new BoardStore([part("2027-01-03", "2027-01-05", [30, 40]), part("2027-01-01", "2027-01-03", [10, 20])]);
  assert.equal(store.stays.length, 1);
  assert.deepEqual(["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05"].map((d) => store.night("A1", d)?.price), [10, 20, 30, 40, undefined]);
  assert.deepEqual(store.pools, [{ id: "p", name: "Pool", villaIds: ["A1"] }]);
  assert.deepEqual(["2027-01-02", "2027-01-03", "2027-01-05"].map((d) => store.poolNight("p", d)?.free.length), [0, 1, undefined]);
  const by = staysByVilla(store.stays);
  assert.equal(stayOn(by.get("A1"), "2027-01-03")?.id, "x");
  assert.equal(stayOn(by.get("A1"), "2027-01-04"), undefined, "the night of check-out is free");
});
