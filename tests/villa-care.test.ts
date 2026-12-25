import test from "node:test";
import assert from "node:assert/strict";
import type { OccupiedRange } from "@/features/availability/villa-availability";
import { dayPart, moveVisit, nextUncovered, suggestCare, visitOn, type CareKind, type CarePlan, type CareVilla } from "@/features/villa-care/care-plan";
import { daysOf, frequencyOf, RHYTHMS } from "@/features/villa-care/rhythm";

const stay = (from: string, to: string, reason: OccupiedRange["reason"] = "guest_booking"): OccupiedRange => ({ from, to, reason, source: "booking", sourceId: from });
const villa = (...ranges: OccupiedRange[]): CareVilla => ({ ranges, checkoutTime: "11:00", checkinTime: "14:00" });
const plan = (kind: CareKind, extra: Partial<CarePlan> = {}): CarePlan => ({
  id: `${kind}-v1`, villaId: "v1", kind, everyDays: kind === "ac" ? 30 : kind === "pool" ? 4 : 7, minutes: 60, withGuests: kind !== "ac", nextDue: "2026-12-26", ...extra,
});
const suggest = (plans: CarePlan[], villas: Record<string, CareVilla>, to: string, tasks: { villaId: string; kind: CareKind; date: string }[] = []) =>
  suggestCare({ plans, villas: new Map(Object.entries(villas)), tasks: tasks.map((t, i) => ({ id: String(i), ...t })), from: "2026-12-26", to });

test("a day is read from the nights around it", () => {
  const ranges = [stay("2026-12-26", "2026-12-29"), stay("2026-12-29", "2026-12-31")];
  assert.deepEqual(
    ["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-29", "2026-12-31", "2027-01-01"].map((d) => dayPart(ranges, d)),
    ["empty", "arrival", "guests", "changeover", "departure", "empty"],
  );
  assert.equal(dayPart([stay("2026-12-26", "2026-12-28", "out_of_order")], "2026-12-27"), "closed");
});

test("noisy work keeps out of a stay and has to fit between check-out and check-in", () => {
  const v = villa(stay("2026-12-26", "2026-12-29"), stay("2026-12-29", "2026-12-31"));
  const ac = { minutes: 90, withGuests: false };
  assert.equal(visitOn(ac, v, "2026-12-27"), null);
  assert.equal(visitOn(ac, v, "2026-12-29")?.time, "11:00");
  assert.equal(visitOn({ ...ac, minutes: 200 }, v, "2026-12-29"), null);
  assert.equal(visitOn({ minutes: 200, withGuests: true }, v, "2026-12-29")?.part, "guests");
  assert.equal(visitOn({ minutes: 60, withGuests: true }, v, "2026-12-27")?.time, "10:00");
  assert.equal(visitOn({ ...ac, emptyOnly: true }, v, "2026-12-31"), null);
});

test("an empty day near the due day wins over a changeover on it", () => {
  const v = villa(stay("2026-12-20", "2026-12-27"), stay("2026-12-27", "2026-12-30"));
  assert.deepEqual(suggest([plan("ac")], { v1: v }, "2027-01-10").suggestions.map((s) => [s.date, s.part, s.late]), [["2026-12-31", "empty", false]]);
});

test("when guests stay on, AC waits for the first possible day and says it is late", () => {
  const v = villa(stay("2026-12-20", "2027-01-15"));
  assert.deepEqual(suggest([plan("ac")], { v1: v }, "2027-01-20").suggestions.map((s) => [s.date, s.late]), [["2027-01-15", true]]);
  const never = suggest([plan("ac")], { v1: villa(stay("2026-12-20", "2027-06-01")) }, "2027-01-20");
  assert.equal(never.suggestions.length, 0);
  assert.deepEqual(never.stuck.map((s) => s.kind), ["ac"]);
});

test("the pool keeps its rhythm, and planned visits are not suggested again", () => {
  const free = suggest([plan("pool")], { v1: villa() }, "2027-01-08").suggestions.map((s) => s.date);
  assert.deepEqual(free, ["2026-12-26", "2026-12-30", "2027-01-03", "2027-01-07"]);
  const planned = suggest([plan("pool")], { v1: villa() }, "2027-01-08", [{ villaId: "v1", kind: "pool", date: "2026-12-30" }]);
  assert.deepEqual(planned.suggestions.map((s) => s.date), ["2026-12-26", "2027-01-03", "2027-01-07"]);
});

test("one team is not sent to every villa on the same day", () => {
  const ids = ["v1", "v2", "v3", "v4", "v5"];
  const days = suggest(ids.map((id) => plan("ac", { id, villaId: id })), Object.fromEntries(ids.map((id) => [id, villa()])), "2027-01-08").suggestions.map((s) => s.date);
  assert.deepEqual(days, ["2026-12-26", "2026-12-26", "2026-12-26", "2026-12-27", "2026-12-27"]);
});

test("a visit covers the due day next to it and moves the rhythm on", () => {
  assert.equal(nextUncovered("2026-12-26", 7, ["2026-12-28"]), "2027-01-04");
  assert.equal(nextUncovered("2026-12-26", 7, ["2026-12-01"]), "2026-12-26");
  assert.equal(nextUncovered("2026-12-26", 7, ["2027-01-02", "2026-12-26"]), "2027-01-09");
});

test("a visit that guests now block moves to the nearest good day", () => {
  const rule = { minutes: 90, withGuests: false };
  const at = (v: CareVilla) => moveVisit({ rule, everyDays: 30, villa: v, date: "2026-12-30", from: "2026-12-26", to: "2027-02-01" })?.date;
  assert.equal(at(villa(stay("2026-12-28", "2027-01-02"))), "2026-12-27");
  assert.equal(at(villa(stay("2026-12-20", "2027-01-20"))), "2027-01-20");
  assert.equal(at(villa(stay("2026-12-20", "2027-06-20"))), undefined);
});

test("every rhythm on the screen survives saving", () => {
  for (const r of RHYTHMS) assert.equal(daysOf(frequencyOf(r.days)), r.days);
});
