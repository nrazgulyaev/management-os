import { test } from "node:test";
import assert from "node:assert/strict";
import { heldTerms, stayTerms } from "../src/features/booking-site/pure";
import { groupVillas, rowLayout } from "../src/components/calendar/board-math";
import type { BoardVilla } from "../src/features/calendar/board-types";
import { yearOnYear } from "../src/features/dashboard/year-on-year";
import { guestTip, type GuestFacts } from "../src/features/front-office/guest-tip-pure";
import { dayRoute, routeLinks } from "../src/features/operations/day-route";
import { bookedWindow, monthlyNetSeries, withBooked } from "../src/features/owner-portal/owner-home-math";
import { readyDot } from "../src/features/readiness/lifecycle";
import { planTileMap, roughly } from "../src/features/villas/tile-map-pure";
import { buildKeyDates } from "../src/lib/development/server/schedule/key-dates-pure";

test("terms of a stay: a date only when the company gave the days", () => {
  const rules = { cancellationPolicy: "moderate", freeCancelDays: 14, balanceDueDays: 30 };
  assert.deepEqual(stayTerms(rules, "2027-03-20", "2027-01-01"), { refund: "free", freeCancelUntil: "2027-03-06", balanceDueOn: "2027-02-18" });
  // The last free day itself is still free; the next day is not.
  assert.equal(stayTerms(rules, "2027-03-20", "2027-03-06").refund, "free");
  assert.equal(stayTerms(rules, "2027-03-20", "2027-03-07").refund, "over");
  // A balance date that has passed means today.
  assert.equal(stayTerms(rules, "2027-03-20", "2027-03-07").balanceDueOn, "2027-03-07");
  assert.equal(stayTerms({ ...rules, cancellationPolicy: "non_refundable" }, "2027-03-20", "2027-01-01").refund, "none");
  assert.deepEqual(stayTerms({ cancellationPolicy: "moderate", freeCancelDays: null, balanceDueDays: null }, "2027-03-20", "2027-01-01"), { refund: null, freeCancelUntil: null, balanceDueOn: null });
});

test("a held stay keeps the terms it was offered with", () => {
  const terms = stayTerms({ cancellationPolicy: null, freeCancelDays: 7, balanceDueDays: null }, "2027-03-20", "2027-01-01");
  assert.deepEqual(heldTerms(JSON.parse(JSON.stringify({ terms }))), terms);
  assert.equal(heldTerms({}), null);
  assert.equal(heldTerms(null), null);
  assert.equal(heldTerms({ terms: { refund: "free", freeCancelUntil: "soon" } })?.refund, null);
});

test("map: every pin fits a phone, near pins become one, public places are rounded", () => {
  const points = [
    { at: { lat: -8.65, lng: 115.13 }, item: "a" },
    { at: { lat: -8.65001, lng: 115.13001 }, item: "b" },
    { at: { lat: -8.51, lng: 115.26 }, item: "c" },
  ];
  const plan = planTileMap(points, { width: 230, height: 220 }, { width: 1200, height: 340 })!;
  assert.deepEqual(plan.pins.map((p) => p.items), [["a", "b"], ["c"]]);
  assert.ok(plan.pins.every((p) => Math.abs(p.x) <= 116 && Math.abs(p.y) <= 111));
  assert.ok(plan.tiles.length > 0 && plan.tiles.every((t) => t.url.startsWith(`https://tile.openstreetmap.org/${plan.zoom}/`)));
  assert.equal(planTileMap([], { width: 1, height: 1 }, { width: 1, height: 1 }), null);
  assert.deepEqual(roughly({ lat: -8.65123, lng: 115.13268 }), { lat: -8.65, lng: 115.135 });
});

test("route of the day: one stop per villa, at most four places in a link", () => {
  const task = (id: string, villaId: string, lat: number | null) => ({ id, title: id, villaId, villaCode: villaId, coordinates: lat === null ? null : { lat, lng: 115 } });
  const { stops, unplaced } = dayRoute([task("1", "A", -8.1), task("2", "B", -8.2), task("3", "A", -8.1), task("4", "C", null)]);
  assert.deepEqual(stops.map((s) => [s.n, s.villaCode, s.tasks.length]), [[1, "A", 2], [2, "B", 1]]);
  assert.deepEqual(unplaced.map((t) => t.id), ["4"]);
  const five = Array.from({ length: 5 }, (_, i) => ({ at: { lat: -8 - i / 10, lng: 115 } }));
  const links = routeLinks(five);
  assert.equal(links.length, 2);
  assert.equal(new URL(links[0]).searchParams.get("waypoints")?.split("|").length, 3);
  assert.equal(new URL(links[1]).searchParams.has("waypoints"), false);
});

test("calendar: readiness dot and project headings", () => {
  assert.equal(readyDot("inspection"), "cleaning");
  assert.equal(readyDot("out_of_order"), "not_ready");
  assert.equal(readyDot("unknown"), null);
  const villa = (id: string, projectId: string) => ({ id, projectId, project: projectId }) as BoardVilla;
  assert.equal(groupVillas([villa("1", "A"), villa("2", "A")], new Set()).groups.length, 0);
  const { rows, groups } = groupVillas([villa("1", "A"), villa("2", "B"), villa("3", "A")], new Set(["A"]));
  assert.deepEqual(rows.map((r) => r.id), ["2"]);
  assert.deepEqual(groups.map((g) => [g.id, g.count, g.folded, g.before]), [["A", 2, true, 0], ["B", 1, false, 0]]);
  const at = rowLayout(1, groups, 50, 30);
  assert.equal(at.height, 110);
  assert.equal(at.top(0), 60);
  assert.equal(at.rowAt(70), 0);
});

test("owner chart: booked money only where no statement exists", () => {
  assert.deepEqual(bookedWindow("2026-12", 2), ["2026-11", "2026-12", "2027-01", "2027-02"]);
  const statements = [{ periodMonth: "2026-11-01", villaCode: "A" }];
  const series = monthlyNetSeries([{ periodMonth: "2026-11-01", netUsd: 900 }], "2026-12", 2);
  const out = withBooked(
    series,
    [
      { villaCode: "A", monthIso: "2026-11", netUsd: 1000 }, // already in a statement
      { villaCode: "B", monthIso: "2026-11", netUsd: 200 },
      { villaCode: "A", monthIso: "2027-01", netUsd: 400 },
      { villaCode: "A", monthIso: "2026-10", netUsd: 5000 }, // too old to wait for a statement
    ],
    statements,
    "2026-12",
    2,
  );
  assert.deepEqual(out.map((p) => [p.monthIso, p.netUsd, p.bookedUsd]), [["2026-11", 900, 200], ["2026-12", 0, undefined], ["2027-01", 0, 400], ["2027-02", 0, undefined]]);
  assert.equal(withBooked(series, [], statements, "2026-12"), series);
});

test("last year: compares the same villas, never invents a figure", () => {
  assert.deepEqual(yearOnYear({ villas: 4, compared: 0, now: { nights: 0, usd: 0 }, then: { nights: 0, usd: 0 } }).rows, []);
  const [occupancy, adr, revenue] = yearOnYear({ villas: 4, compared: 2, now: { nights: 45, usd: 9000 }, then: { nights: 30, usd: 7500 } }).rows;
  assert.deepEqual(occupancy, { key: "occupancy", now: 75, then: 50, change: 25 });
  assert.deepEqual(adr, { key: "adr", now: 200, then: 250, change: -20 });
  assert.deepEqual(revenue, { key: "revenue", now: 9000, then: 7500, change: 20 });
  const empty = yearOnYear({ villas: 1, compared: 1, now: { nights: 10, usd: 1000 }, then: { nights: 0, usd: 0 } }).rows;
  assert.deepEqual(empty.map((r) => r.change), [33.3, null, null]);
});

test("guest tip: stored facts in two lines, nothing when we know nothing", () => {
  const none: GuestFacts = { pastStays: 0, lastVilla: null, lastCheckOut: null, language: "en", children: 0, dietary: null, mobility: null, request: " ", arrivalTime: null };
  assert.deepEqual(guestTip(none), []);
  assert.deepEqual(guestTip({ ...none, pastStays: 2, lastVilla: "Villa Sea", lastCheckOut: "2026-05-12", language: "ru", children: 1, dietary: "No nuts.", request: "Baby cot" }), [
    "3rd stay with you, last time Villa Sea, May 2026. Prefers Russian. 1 child.",
    "Asked: Baby cot. Food: No nuts.",
  ]);
  assert.ok(guestTip({ ...none, pastStays: 11 })[0].startsWith("12th"));
  assert.ok(guestTip({ ...none, request: "x".repeat(500) })[0].length < 160);
});

test("key dates: payments of one day are one mark, the project's handover fills a gap", () => {
  const permits = [{ label: "Building permit", target: "2027-02-01", actual: "2027-02-10" }, { label: "No date", target: null, actual: null }];
  const out = buildKeyDates({
    payments: [{ date: "2027-01-05", status: "paid" }, { date: "2027-01-05", status: "invoiced" }, { date: null, status: "pending" }],
    permits,
    milestones: [],
    handover: "2027-12-01",
  });
  assert.deepEqual(out, [
    { kind: "payment", date: "2027-01-05", label: "2 payments, 1 paid", done: false },
    { kind: "approval", date: "2027-02-10", label: "Building permit", done: true },
    { kind: "handover", date: "2027-12-01", label: "Planned handover", done: false },
  ]);
  const own = buildKeyDates({ payments: [], permits: [], milestones: [{ kind: "handover", label: "Keys", target: "2027-11-01", actual: null }], handover: "2027-12-01" });
  assert.deepEqual(own.map((d) => d.label), ["Keys"]);
});
