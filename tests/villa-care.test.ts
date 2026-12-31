import test from "node:test";
import assert from "node:assert/strict";
import type { OccupiedRange } from "@/features/availability/villa-availability";
import { DEFAULT_NORMS, workMinutes } from "@/features/operations/workday-pure";
import { dayPart, makeCrew, nextUncovered, settleVisits, suggestCare, takeCommonArea, visitOn, weeklyWork, type CareKind, type CarePlan, type CareVilla, type PlannedVisit } from "@/features/villa-care/care-plan";
import { daysOf, frequencyOf, RHYTHMS } from "@/features/villa-care/rhythm";
import { groupBy } from "@/lib/group-by";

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
  assert.deepEqual(suggest([plan("ac")], { v1: v }, "2027-01-20").suggestions.map((s) => [s.date, s.late]), [["2027-01-15", "guests"]]);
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

const planned = (id: string, date: string, extra: Partial<PlannedVisit> = {}): PlannedVisit => ({
  id, villaId: id, kind: "pool", date, start: 600, workerId: "g", fixed: false, everyDays: 4, rule: { minutes: 60, withGuests: true }, ...extra,
});
const settle = (visits: PlannedVisit[], villas: Record<string, CareVilla> = {}, norms = DEFAULT_NORMS, off?: (d: string) => boolean) =>
  settleVisits({ visits, villas: new Map(visits.map((v) => [v.villaId, villas[v.villaId] ?? villa()])), crew: makeCrew(norms, [{ id: "g", off }]), from: "2026-12-26", to: "2027-02-01" });

test("a visit that guests now block moves to the nearest good day", () => {
  const at = (v: CareVilla) => settle([planned("v1", "2026-12-30", { kind: "ac", everyDays: 30, rule: { minutes: 90, withGuests: false } })], { v1: v }).get("v1")?.move;
  assert.equal(at(villa(stay("2026-12-28", "2027-01-02")))?.to, "2026-12-27");
  assert.equal(at(villa(stay("2026-12-20", "2027-01-20")))?.to, "2027-01-20");
  assert.deepEqual(at(villa(stay("2026-12-20", "2027-06-20"))), { why: "guests", to: null, start: null, workerId: null });
  assert.equal(at(villa()), null);
});

test("eight pools on one day: the gardener keeps four, one after another, the rest move next to it", () => {
  const settled = settle(Array.from({ length: 8 }, (_, i) => planned(`v${i}`, "2027-01-05")));
  const stays = [...settled.values()].filter((s) => !s.move);
  assert.deepEqual(stays.map((s) => s.start).sort((a, b) => a! - b!), [480, 600, 670, 740]);
  const moves = [...settled.values()].flatMap((s) => (s.move ? [s.move] : []));
  assert.deepEqual(moves.map((m) => [m.why, m.to]), [["full", "2027-01-04"], ["full", "2027-01-04"], ["full", "2027-01-04"], ["full", "2027-01-04"]]);
});

test("new visits for eight villas never pile up on one day, and one person's hours are shared by all the work", () => {
  const ids = Array.from({ length: 8 }, (_, i) => `v${i}`);
  const crew = makeCrew(DEFAULT_NORMS, [{ id: "g", off: (d) => new Date(d).getUTCDay() === 0 }]);
  for (let d = 26; d <= 31; d++) takeCommonArea(crew, `2026-12-${d}`, 90, "c");
  const plans = ids.flatMap((id) => [plan("pool", { id: `p${id}`, villaId: id }), plan("garden", { id: `g${id}`, villaId: id, minutes: 60 })]);
  const { suggestions } = suggestCare({ plans, villas: new Map(ids.map((id) => [id, villa()])), tasks: [], from: "2026-12-26", to: "2027-01-20", crew });
  const byDay = groupBy(suggestions, (s) => s.date);
  assert.ok(byDay.size > 15);
  for (const [day, list] of byDay) {
    assert.notEqual(new Date(day).getUTCDay(), 0, `${day} is the day off`);
    assert.ok(list.filter((s) => s.kind === "pool").length <= 4 && list.filter((s) => s.kind === "garden").length <= 3, day);
    assert.ok(list.length * 70 - 10 + (day <= "2026-12-31" ? 100 : 0) <= workMinutes(DEFAULT_NORMS), `${day}: ${list.length}`);
    assert.equal(new Set(list.map((s) => s.time)).size, list.length, `${day}: two places at the same hour`);
  }
});

test("the due day is taken when the villa is empty then; between guests the pool goes before the next arrival", () => {
  const v = villa(stay("2026-12-20", "2026-12-26"), stay("2026-12-26", "2027-01-20"));
  const [first] = suggest([plan("pool")], { v1: v }, "2026-12-28").suggestions;
  assert.deepEqual([first!.date, first!.time, first!.part], ["2026-12-26", "11:00", "changeover"]);
});

test("a visit nobody has room for near its day is late because of the team, not of the guests", () => {
  const ids = ["v1", "v2", "v3"];
  const norms = { ...DEFAULT_NORMS, acPerDay: 1 };
  const { suggestions } = suggestCare({ plans: ids.map((id) => plan("ac", { id, villaId: id, everyDays: 3 })), villas: new Map(ids.map((id) => [id, villa()])), tasks: [], from: "2026-12-26", to: "2026-12-30", crew: makeCrew(norms) });
  assert.deepEqual(suggestions.slice(0, 3).map((s) => [s.date, s.late]), [["2026-12-26", false], ["2026-12-27", false], ["2026-12-28", "full"]]);
});

test("the week says how much work there is against the hours people have", () => {
  const eight = Array.from({ length: 8 }, () => [{ kind: "pool" as const, minutes: 60, everyDays: 4 }, { kind: "garden" as const, minutes: 120, everyDays: 7 }]).flat();
  assert.deepEqual(weeklyWork({ plans: eight, common: [{ minutes: 90, everyDays: 1 }], norms: DEFAULT_NORMS, daysOff: [1] }), { need: 2720, have: 2520 });
});

test("every rhythm on the screen survives saving", () => {
  for (const r of RHYTHMS) assert.equal(daysOf(frequencyOf(r.days)), r.days);
});
