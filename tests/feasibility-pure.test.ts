/**
 * Dev OS project feasibility — pure engine: cashflow timing, totals, IRR,
 * breakevens, max land bid, scenarios, sensitivity grid.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addMonths,
  applyScenario,
  breakeven,
  buildSnapshot,
  computeFeasibility,
  DEFAULT_SCENARIOS,
  defaultInputs,
  maxLandBid,
  npvMonthly,
  runScenarios,
  salesSchedule,
  sensitivityGrid,
  spendCurve,
  validateInputs,
  xirrMonthly,
  type FeasibilityInputs,
} from "../src/lib/development/feasibility/feasibility-pure";

function sample(): FeasibilityInputs {
  const i = defaultInputs("2027-01");
  i.land = { price: 600_000, upfrontPct: 50, balanceMonth: 6, acquisitionCostsPct: 3 };
  i.build = { hardCost: 2_000_000, softCostPct: 10, contingencyPct: 5, startMonth: 3, durationMonths: 14, curve: "s_curve" };
  i.sales = {
    units: 8,
    avgPrice: 550_000,
    launchMonth: 1,
    unitsPerMonth: 1,
    depositPct: 30,
    duringBuildPct: 40,
    commissionPct: 5,
    marketingPct: 2,
    saleTaxPct: 2.5,
  };
  return i;
}

test("helpers: months, curves, sales schedule", () => {
  assert.equal(addMonths("2027-11", 3), "2028-02");
  assert.equal(addMonths("2027-01", 0), "2027-01");
  const s = spendCurve(10, "s_curve");
  assert.ok(Math.abs(s.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(s[5] > s[0], "s-curve peaks mid-build");
  assert.deepEqual(spendCurve(4, "even"), [0.25, 0.25, 0.25, 0.25]);
  const sch = salesSchedule(5, 2, 1);
  assert.deepEqual([...sch.entries()], [[1, 2], [2, 2], [3, 1]]);
});

test("totals reconcile: cashflows sum to profit, costs add up", () => {
  const r = computeFeasibility(sample());
  assert.equal(r.gdv, 8 * 550_000);
  const sumNet = r.months.reduce((a, m) => a + m.net, 0);
  assert.ok(Math.abs(sumNet - r.profit) < 0.01, `net ${sumNet} vs profit ${r.profit}`);
  const c = r.costs;
  assert.ok(Math.abs(c.acquisition - 18_000) < 1e-6);
  assert.ok(Math.abs(c.soft - 200_000) < 1e-6);
  assert.ok(Math.abs(c.contingency - 110_000) < 1e-6);
  assert.ok(Math.abs(c.commission - 220_000) < 1e-6);
  assert.ok(Math.abs(c.saleTax - 110_000) < 1e-6);
  const revenue = r.months.reduce((a, m) => a + m.revenue, 0);
  assert.ok(Math.abs(revenue - r.gdv) < 0.01, "every sale is fully collected");
  assert.equal(r.handoverMonth, 17);
  assert.ok(r.peakFunding > 0);
  assert.ok(r.irr !== null && r.irr > 0);
  assert.ok(r.profitOnCost !== null && Math.abs(r.profitOnCost - r.profit / c.total) < 1e-12);
});

test("payment plan timing: deposit at sale, balance at handover, late sales paid in full", () => {
  const i = sample();
  i.sales = { ...i.sales, units: 1, unitsPerMonth: 1, launchMonth: 2, commissionPct: 0, marketingPct: 0, saleTaxPct: 0 };
  const r = computeFeasibility(i);
  assert.ok(Math.abs(r.months[2].revenue - 165_000) < 1e-6, "30% deposit");
  assert.ok(Math.abs(r.months[17].revenue - 165_000) < 1e-6, "30% balance at handover");
  const during = r.months.slice(3, 17).reduce((a, m) => a + m.revenue, 0);
  assert.ok(Math.abs(during - 220_000) < 1e-6, "40% during build");
  // sold after handover → full price that month
  i.sales.launchMonth = 20;
  const r2 = computeFeasibility(i);
  assert.ok(Math.abs(r2.months[20].revenue - 550_000) < 1e-6);
});

test("IRR / NPV basics", () => {
  // −100 now, +110 in 12 months → 10%/yr
  const flows = [-100, ...Array(11).fill(0), 110];
  const irr = xirrMonthly(flows)!;
  assert.ok(Math.abs(irr - 0.1) < 1e-6, String(irr));
  assert.ok(Math.abs(npvMonthly(flows, 0.1)) < 1e-6);
  assert.equal(xirrMonthly([100, 50]), null, "no outflow → no IRR");
  assert.equal(xirrMonthly([-100, -5]), null);
});

test("scenarios move the right way; downside worse than upside", () => {
  const runs = runScenarios(sample(), DEFAULT_SCENARIOS);
  const by = Object.fromEntries(runs.map((r) => [r.key, r.result]));
  assert.ok(by.downside.profit < by.base.profit && by.base.profit < by.upside.profit);
  assert.ok((by.downside.irr ?? -1) < (by.base.irr ?? 0));
  assert.equal(by.downside.handoverMonth, by.base.handoverMonth + 3, "delay pushes handover");
  const adj = applyScenario(sample(), { pricePct: -10, costPct: 10, pacePct: -50, delayMonths: 0 });
  assert.equal(adj.sales.avgPrice, 495_000);
  assert.ok(Math.abs(adj.build.hardCost - 2_200_000) < 1e-6);
  assert.equal(adj.sales.unitsPerMonth, 0.5);
});

test("breakeven: price drop and cost overrun land on ~zero profit", () => {
  const i = sample();
  const be = breakeven(i);
  assert.ok(be.priceDrop !== null && be.priceDrop > 0 && be.priceDrop < 1);
  const atBe = computeFeasibility({ ...i, sales: { ...i.sales, avgPrice: i.sales.avgPrice * (1 - be.priceDrop!) } });
  assert.ok(Math.abs(atBe.profit) < 50, `profit at breakeven ${atBe.profit}`);
  assert.ok(be.costOverrun !== null && be.costOverrun > 0);
  assert.ok(be.unitsToCover !== null && be.unitsToCover < i.sales.units);
  // loss-making → nulls
  const loss = { ...i, sales: { ...i.sales, avgPrice: 100_000 } };
  assert.equal(breakeven(loss).priceDrop, null);
});

test("max land bid meets both targets and is binding on one", () => {
  const i = sample();
  const bid = maxLandBid(i);
  assert.ok(bid.bid !== null && bid.byIrr !== null && bid.byProfitOnCost !== null);
  assert.equal(bid.bid, Math.min(bid.byIrr!, bid.byProfitOnCost!));
  const at = computeFeasibility({ ...i, land: { ...i.land, price: bid.bid! } });
  assert.ok((at.irr ?? 0) >= i.targets.targetIrrPct / 100 - 1e-4);
  assert.ok((at.profitOnCost ?? 0) >= i.targets.targetProfitOnCostPct / 100 - 1e-4);
  // impossible target
  const hard = { ...i, targets: { ...i.targets, targetProfitOnCostPct: 500 } };
  const none = maxLandBid(hard);
  assert.equal(none.byProfitOnCost, null);
  assert.equal(none.bid, null);
});

test("sensitivity grid: centre equals base, monotone in price and cost", () => {
  const i = sample();
  const g = sensitivityGrid(i);
  const base = computeFeasibility(i);
  assert.ok(Math.abs(g.cells[2][2].profit - base.profit) < 1e-6);
  assert.ok(g.cells[4][2].profit > g.cells[0][2].profit, "higher price → more profit");
  assert.ok(g.cells[2][0].profit > g.cells[2][4].profit, "higher cost → less profit");
});

test("validation and snapshot", () => {
  const blank = defaultInputs("2027-01");
  const errs = validateInputs(blank);
  assert.ok(errs.some((e) => /unit/.test(e)) && errs.some((e) => /price/.test(e)));
  assert.deepEqual(validateInputs(sample()), []);
  assert.ok(validateInputs({ ...sample(), startMonth: "2027-13" }).length > 0);
  const snap = buildSnapshot("Base case", sample(), DEFAULT_SCENARIOS, new Date("2026-12-20T00:00:00Z"));
  assert.equal(snap.scenarios.length, 3);
  assert.equal(snap.handoverLabel, "2028-06");
  assert.equal(snap.units, 8);
  assert.ok(snap.scenarios.every((s) => Number.isInteger(s.gdv)));
});

test("IRR is capped for projects funded almost entirely by buyers", () => {
  assert.equal(xirrMonthly([-1, 1000]), 10);
  const i = sample();
  i.land.price = 0;
  const r = computeFeasibility(i);
  assert.equal(r.irr, 10);
});
