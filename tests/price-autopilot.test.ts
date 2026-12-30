import test from "node:test";
import assert from "node:assert/strict";
import { readAnswer } from "@/features/price-autopilot/assistant-pure";
import { conditionsText, decideNight, gapsOf, holds, median, scenarioSchema, type NightFacts, type Scenario } from "@/features/price-autopilot/scenario";
import { channelNights, quoteNight, quoteStay } from "@/features/dynamic-pricing/quote-pure";
import type { NightSetting, RuleBundle } from "@/features/dynamic-pricing/rule-types";

const night = (extra: Partial<NightFacts> = {}): NightFacts => ({
  date: "2026-12-31", ahead: 3, villaBooked: 30, allBooked: 60, gap: null, firstOfGap: false, quiet: 20, ruleMinor: 20_000n, ruleMinStay: 2, marketMinor: null, ...extra,
});
const scenario = (id: string, conditions: Scenario["conditions"], effect: Scenario["effect"]): Scenario => ({ id, name: id, villaIds: null, conditions, effect });
const wide = { maxChange: 60, maxDaily: 60 };

test("every condition has to hold", () => {
  assert.equal(holds({}, night()), true);
  assert.equal(holds({ ahead: { from: 0, to: 3 }, booked: { who: "villa", from: 0, to: 30 } }, night()), true);
  assert.equal(holds({ ahead: { from: 0, to: 2 }, booked: { who: "villa", from: 0, to: 30 } }, night()), false);
  assert.equal(holds({ booked: { who: "all", from: 0, to: 30 } }, night()), false);
  assert.equal(holds({ weekdays: [4] }, night()), true, "31 December 2026 is a Thursday");
  assert.equal(holds({ weekdays: [5, 6] }, night()), false);
  assert.equal(holds({ dates: { from: "2026-12-31", to: "2026-12-31" } }, night()), true);
  assert.equal(holds({ quiet: 21 }, night()), false);
  assert.equal(holds({ quiet: 21 }, night({ quiet: null })), true, "a villa never booked is quiet");
  assert.equal(holds({ gap: 2 }, night({ gap: 3 })), false);
  assert.equal(holds({ gap: 2 }, night()), false, "nothing after the night is not a gap");
});

test("competitor conditions wait for competitor prices", () => {
  const above = { market: { side: "above" as const, percent: 10 } };
  assert.equal(holds(above, night()), false);
  assert.equal(holds(above, night({ marketMinor: 18_000n })), true);
  assert.equal(holds(above, night({ marketMinor: 19_000n })), false);
  assert.equal(holds({ market: { side: "below", percent: 20 } }, night({ marketMinor: 25_000n })), true);
  const toMarket = [scenario("m", {}, { price: { market: -5 } })];
  assert.equal(decideNight(night(), toMarket, wide, 0).percent, 0);
  assert.equal(decideNight(night({ marketMinor: 22_100n }), toMarket, wide, 0).percent, 5, "221 less 5% is 210, 5% above 200");
});

test("scenarios add up, then the limits cut", () => {
  const both = [scenario("a", {}, { price: { percent: -15 } }), scenario("b", {}, { price: { percent: -15 } }), scenario("c", { ahead: { from: 50, to: 60 } }, { price: { percent: 40 } })];
  assert.deepEqual(decideNight(night(), both, wide, 0), { percent: -30, minStay: null, held: null, reasons: [{ id: "a", name: "a", percent: -15 }, { id: "b", name: "b", percent: -15 }] });
  assert.equal(decideNight(night(), both, { maxChange: 25, maxDaily: 25 }, 0).held, "total");
  const step = decideNight(night(), both, { maxChange: 25, maxDaily: 10 }, 0);
  assert.deepEqual([step.percent, step.held], [-10, "daily"]);
  assert.equal(decideNight(night(), both, { maxChange: 25, maxDaily: 10 }, -10).percent, -20);
  assert.equal(decideNight(night(), [], { maxChange: 25, maxDaily: 10 }, -25).percent, -15, "going back is a step a day too");
});

test("a short gap can be sold whole", () => {
  const gaps = gapsOf([true, true, false, true, false, false, true].map((free, i) => ({ date: `d${i}`, free })));
  assert.deepEqual([gaps.get("d0"), gaps.get("d1"), gaps.get("d3"), gaps.get("d6")], [{ length: 2, first: true }, { length: 2, first: false }, { length: 1, first: true }, undefined]);
  const fit = [scenario("g", { gap: 2 }, { fitGap: true })];
  assert.equal(decideNight(night({ gap: 1, firstOfGap: true }), fit, wide, 0).minStay, 1);
  assert.equal(decideNight(night({ gap: 2, firstOfGap: false, ruleMinStay: 3 }), fit, wide, 0).minStay, null, "only the first night opens, so the whole gap is taken");
  assert.equal(decideNight(night({ gap: 2, firstOfGap: true, ruleMinStay: 2 }), fit, wide, 0).minStay, null);
});

test("the middle price", () => {
  assert.equal(median([]), null);
  assert.equal(median([300n, 100n, 200n]), 200n);
  assert.equal(median([300n, 100n]), 200n);
});

test("a scenario that does nothing or makes no sense is refused", () => {
  const ok = { name: "Last minute", villaIds: null, conditions: { ahead: { from: 0, to: 7 } }, effect: { price: { percent: -10 } } };
  assert.equal(scenarioSchema.safeParse(ok).success, true);
  for (const bad of [
    { ...ok, effect: {} },
    { ...ok, effect: { price: { percent: 0 } } },
    { ...ok, effect: { price: { percent: -90 } } },
    { ...ok, effect: { fitGap: true } },
    { ...ok, conditions: { ahead: { from: 9, to: 7 } } },
    { ...ok, conditions: { weather: "rain" } },
    { ...ok, conditions: { ahead: { from: NaN, to: 7 } } },
    { ...ok, villaIds: [] },
  ]) assert.equal(scenarioSchema.safeParse(bad).success, false, JSON.stringify(bad));
  assert.equal(conditionsText({ ahead: { from: 0, to: 7 }, weekdays: [5, 6] }), "When the night is within 7 days, and it is Friday or Saturday night");
});

const bundle: RuleBundle = {
  ruleSet: { id: "r", ruleSetCode: "r", name: "Base", scopeType: "global", projectId: null, villaId: null, status: "active", priority: 1, currency: "USD", baseRateMinor: 20_000n, minRateMinor: 15_000n, maxRateMinor: null },
  dayOfWeek: [], occupancy: [], closeOut: [], stopSell: [],
  channels: [{ id: "c", ruleSetId: "r", channelKey: "airbnb", modifierType: "percent", modifierValueNumeric: 0.2, modifierAmountMinor: null, commissionModel: null, status: "active" }],
  minStay: [{ id: "m", ruleSetId: "r", name: "Three nights", startsOn: null, endsOn: null, weekdayMask: null, minLos: 3, maxLos: null, priority: 1, status: "active" }],
};
const set = (auto: NightSetting["auto"], extra: Partial<NightSetting> = {}): NightSetting => ({ priceMinor: null, minStay: null, closed: false, closedToArrival: false, closedToDeparture: false, auto, ...extra });
const sent = (setting: NightSetting, channelKey = "airbnb") => channelNights({ from: "2026-12-31", to: "2027-01-01", today: "2026-12-28", channelKey, bundle, settings: { "2026-12-31": setting }, explain: true })[0]!;

test("the price engine: under the channel markup, above the lowest price, never over a typed price", () => {
  assert.equal(sent(set({ percent: -10, minStay: null, reason: "Last minute" }), "direct").priceMinor, 18_000n);
  assert.equal(sent(set({ percent: -10, minStay: null, reason: "Last minute" })).priceMinor, 21_600n);
  assert.match(sent(set({ percent: -10, minStay: null, reason: "Last minute" })).reason!, /^Last minute −10%/);
  assert.equal(sent(set({ percent: -50, minStay: null, reason: "x" }), "direct").priceMinor, 15_000n);
  assert.equal(sent(set({ percent: -10, minStay: 1, reason: "x" }, { priceMinor: 33_000n, minStay: 4 })).priceMinor, 33_000n);
  assert.equal(sent(set({ percent: -10, minStay: 1, reason: "x" }, { priceMinor: 33_000n, minStay: 4 })).minStay, 4);
  assert.equal(sent(set({ percent: 0, minStay: 1, reason: "x" })).minStay, 1);
  assert.equal(quoteNight({ date: "2026-12-31", today: "2026-12-28", channelKey: "direct", occupancy: 0, bundle }).finalRateMinor, 20_000n);
});

test("a direct guest is quoted the same price and may book the gap", () => {
  const stay = (auto: NightSetting["auto"]) => quoteStay({ checkIn: "2026-12-31", checkOut: "2027-01-01", today: "2026-12-28", channelKey: "direct", bundle, nightSettings: { "2026-12-31": set(auto) } });
  assert.equal(stay(undefined).reason, "min_los");
  assert.deepEqual([stay({ percent: 5, minStay: 1, reason: "Gap" }).reason, stay({ percent: 5, minStay: 1, reason: "Gap" }).totalMinor], ["ok", 21_000n]);
});

test("the assistant's answer: only edits that fit are kept", () => {
  const names = { villas: new Map([["V1", "11111111-1111-4111-8111-111111111111"]]), scenarios: new Map([["S1", "s-1"]]) };
  const good = { name: "Weekend", villas: ["V1"], conditions: { weekdays: [5] }, effect: { price: { percent: 8 } } };
  const read = readAnswer(
    "Here you go:\n```json\n" +
      JSON.stringify({
        summary: "Fine.",
        findings: ["One"],
        proposals: [
          { action: "create", scenario: good, why: "Fridays sell out." },
          { action: "create", scenario: { ...good, villas: ["V9"] }, why: "Unknown villa." },
          { action: "create", scenario: { ...good, effect: { price: { percent: -95 } } }, why: "Too deep." },
          { action: "pause", id: "S9", why: "Unknown scenario." },
          { action: "pause", id: "S1", why: "Brings nothing." },
          { action: "change", id: "S1", scenario: good, why: "Second edit of the same one." },
        ],
      }) +
      "\n```",
    names,
  );
  assert.deepEqual(read.proposals.map((p) => [p.action, p.scenarioId]), [["create", null], ["pause", "s-1"]]);
  assert.deepEqual(read.proposals[0]!.scenario!.villaIds, ["11111111-1111-4111-8111-111111111111"]);
  assert.equal(read.dropped, 4);
  assert.throws(() => readAnswer("I cannot do that.", names));
});
