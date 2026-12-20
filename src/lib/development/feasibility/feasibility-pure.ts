/**
 * Project feasibility model — pure engine (no DB, runs on server and client).
 *
 * Monthly, unlevered (before financing and investor fees) development
 * cashflow for an off-plan villa project:
 *
 *   land (upfront + balance) + acquisition costs
 *   build (hard cost spread over the build, soft costs, contingency)
 *   sales (units sold at a pace; each sale pays a deposit, instalments
 *          during construction and the balance at handover)
 *   sale costs (agent commission at sale, marketing over the sales period,
 *               final tax on each receipt)
 *
 * All money is whole USD (floats); the UI rounds for display. Month 0 is
 * `startMonth` (YYYY-MM). Results: GDV, cost, profit, profit on cost,
 * margin, XIRR, NPV, peak funding, payback, breakevens, max land bid,
 * scenarios and a sensitivity grid.
 */

export interface FeasibilityInputs {
  /** First month of the model, "YYYY-MM". */
  startMonth: string;
  land: {
    price: number;
    /** % of price paid in month 0. */
    upfrontPct: number;
    /** Month the balance is paid (0 = all at once). */
    balanceMonth: number;
    /** Notary, taxes, due diligence — % of land price, paid in month 0. */
    acquisitionCostsPct: number;
  };
  build: {
    hardCost: number;
    /** Design, permits (PBG), supervision — % of hard cost. */
    softCostPct: number;
    contingencyPct: number;
    startMonth: number;
    durationMonths: number;
    curve: "even" | "s_curve";
  };
  sales: {
    units: number;
    avgPrice: number;
    launchMonth: number;
    unitsPerMonth: number;
    /** % of price paid at sale. */
    depositPct: number;
    /** % of price paid in equal instalments until the build ends. */
    duringBuildPct: number;
    /** Agent commission, % of price, paid in the sale month. */
    commissionPct: number;
    /** Marketing budget, % of GDV, spread over the selling months. */
    marketingPct: number;
    /** Final income tax on sale receipts (Indonesia PPh 4(2) — 2.5%). */
    saleTaxPct: number;
  };
  targets: {
    /** NPV discount rate, % per year. */
    discountRatePct: number;
    targetIrrPct: number;
    targetProfitOnCostPct: number;
  };
}

export interface ScenarioAdjust {
  /** Sale price change, % (−10 = 10% cheaper). */
  pricePct: number;
  /** Build cost change (hard + soft), %. */
  costPct: number;
  /** Sales pace change, % (−30 = 30% slower). */
  pacePct: number;
  /** Extra build months. */
  delayMonths: number;
}

export type ScenarioKey = "base" | "downside" | "upside";
export type Scenarios = Record<ScenarioKey, ScenarioAdjust>;

export const SCENARIO_LABEL: Record<ScenarioKey, string> = {
  base: "Base",
  downside: "Downside",
  upside: "Upside",
};

export const DEFAULT_SCENARIOS: Scenarios = {
  base: { pricePct: 0, costPct: 0, pacePct: 0, delayMonths: 0 },
  downside: { pricePct: -10, costPct: 10, pacePct: -30, delayMonths: 3 },
  upside: { pricePct: 5, costPct: -5, pacePct: 20, delayMonths: 0 },
};

export function defaultInputs(startMonth: string): FeasibilityInputs {
  return {
    startMonth,
    land: { price: 0, upfrontPct: 100, balanceMonth: 0, acquisitionCostsPct: 3 },
    build: {
      hardCost: 0,
      softCostPct: 10,
      contingencyPct: 5,
      startMonth: 3,
      durationMonths: 14,
      curve: "s_curve",
    },
    sales: {
      units: 0,
      avgPrice: 0,
      launchMonth: 1,
      unitsPerMonth: 1,
      depositPct: 30,
      duringBuildPct: 40,
      commissionPct: 5,
      marketingPct: 2,
      saleTaxPct: 2.5,
    },
    targets: { discountRatePct: 12, targetIrrPct: 20, targetProfitOnCostPct: 25 },
  };
}

/** Problems that make the model meaningless; empty = OK. */
export function validateInputs(i: FeasibilityInputs): string[] {
  const out: string[] = [];
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(i.startMonth)) out.push("Start month must be YYYY-MM.");
  if (i.sales.units <= 0) out.push("Add at least one unit to sell.");
  if (i.sales.avgPrice <= 0) out.push("Set an average sale price.");
  if (i.sales.unitsPerMonth <= 0) out.push("Sales pace must be above zero.");
  if (i.build.durationMonths < 1) out.push("Build duration must be at least 1 month.");
  if (i.sales.depositPct + i.sales.duringBuildPct > 100)
    out.push("Deposit + instalments during build can't exceed 100%.");
  if (i.land.upfrontPct > 100) out.push("Land upfront can't exceed 100%.");
  return out;
}

export interface MonthFlow {
  month: number;
  label: string; // YYYY-MM
  land: number; // negative = outflow
  build: number;
  saleCosts: number;
  revenue: number;
  net: number;
  cumulative: number;
}

export interface FeasibilityResult {
  gdv: number;
  costs: {
    land: number;
    acquisition: number;
    hard: number;
    soft: number;
    contingency: number;
    commission: number;
    marketing: number;
    saleTax: number;
    total: number;
  };
  profit: number;
  profitOnCost: number | null;
  margin: number | null;
  irr: number | null;
  npv: number;
  peakFunding: number;
  /** First month from which cumulative cash stays ≥ 0; null = never. */
  paybackMonth: number | null;
  handoverMonth: number;
  lastSaleMonth: number;
  months: MonthFlow[];
}

const EPS = 1e-9;

export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

/** Weights summing to 1 over `n` months. S-curve = sine-shaped spend. */
export function spendCurve(n: number, curve: "even" | "s_curve"): number[] {
  if (n <= 0) return [];
  if (curve === "even" || n < 3) return Array.from({ length: n }, () => 1 / n);
  const w = Array.from({ length: n }, (_, k) => Math.sin((Math.PI * (k + 0.5)) / n));
  const s = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / s);
}

/** Units sold per month, starting at launch, last month takes the rest. */
export function salesSchedule(units: number, perMonth: number, launch: number): Map<number, number> {
  const out = new Map<number, number>();
  if (units <= 0 || perMonth <= 0) return out;
  let left = units;
  let m = Math.max(0, launch);
  while (left > EPS) {
    const q = Math.min(perMonth, left);
    out.set(m, q);
    left -= q;
    m++;
    if (m > launch + 1200) break;
  }
  return out;
}

export function computeFeasibility(i: FeasibilityInputs): FeasibilityResult {
  const b = i.build;
  const s = i.sales;
  const buildStart = Math.max(0, Math.round(b.startMonth));
  const duration = Math.max(1, Math.round(b.durationMonths));
  const buildEnd = buildStart + duration - 1; // last build month
  const handover = buildEnd + 1;

  const flows = new Map<number, { land: number; build: number; saleCosts: number; revenue: number }>();
  const at = (m: number) => {
    let f = flows.get(m);
    if (!f) {
      f = { land: 0, build: 0, saleCosts: 0, revenue: 0 };
      flows.set(m, f);
    }
    return f;
  };

  // Land
  const landPrice = Math.max(0, i.land.price);
  const upfront = (landPrice * clampPct(i.land.upfrontPct)) / 100;
  const acquisition = (landPrice * Math.max(0, i.land.acquisitionCostsPct)) / 100;
  at(0).land -= upfront + acquisition;
  at(Math.max(0, Math.round(i.land.balanceMonth))).land -= landPrice - upfront;

  // Build
  const hard = Math.max(0, b.hardCost);
  const soft = (hard * Math.max(0, b.softCostPct)) / 100;
  const contingency = ((hard + soft) * Math.max(0, b.contingencyPct)) / 100;
  const weights = spendCurve(duration, b.curve);
  weights.forEach((w, k) => {
    at(buildStart + k).build -= (hard + contingency) * w;
  });
  // Soft costs: half before the build (design, permits), half during.
  const preMonths = Math.max(1, buildStart);
  for (let k = 0; k < preMonths; k++) at(k).build -= soft / 2 / preMonths;
  for (let k = 0; k < duration; k++) at(buildStart + k).build -= soft / 2 / duration;

  // Sales
  const price = Math.max(0, s.avgPrice);
  const schedule = salesSchedule(s.units, s.unitsPerMonth, Math.round(s.launchMonth));
  const depositPct = clampPct(s.depositPct) / 100;
  const duringPct = Math.min(clampPct(s.duringBuildPct) / 100, 1 - depositPct);
  const taxRate = Math.max(0, s.saleTaxPct) / 100;
  let gdv = 0;
  let commission = 0;
  let lastSaleMonth = 0;
  const receive = (m: number, amt: number) => {
    at(m).revenue += amt;
    at(m).saleCosts -= amt * taxRate;
  };
  for (const [m, q] of schedule) {
    const value = price * q;
    gdv += value;
    lastSaleMonth = Math.max(lastSaleMonth, m);
    const comm = (value * Math.max(0, s.commissionPct)) / 100;
    commission += comm;
    at(m).saleCosts -= comm;
    if (m >= handover) {
      receive(m, value); // finished stock: paid in full
      continue;
    }
    receive(m, value * depositPct);
    const instStart = m + 1;
    const instMonths = buildEnd - instStart + 1;
    const during = value * duringPct;
    if (instMonths > 0) {
      for (let k = 0; k < instMonths; k++) receive(instStart + k, during / instMonths);
    } else {
      receive(handover, during);
    }
    receive(handover, value * (1 - depositPct - duringPct));
  }
  const marketing = (gdv * Math.max(0, s.marketingPct)) / 100;
  const launch = Math.max(0, Math.round(s.launchMonth));
  const mktMonths = Math.max(1, lastSaleMonth - launch + 1);
  for (let k = 0; k < mktMonths; k++) at(launch + k).saleCosts -= marketing / mktMonths;
  const saleTax = gdv * taxRate;

  // Assemble
  const lastMonth = Math.max(...flows.keys(), handover);
  const months: MonthFlow[] = [];
  let cum = 0;
  let peak = 0;
  for (let m = 0; m <= lastMonth; m++) {
    const f = flows.get(m) ?? { land: 0, build: 0, saleCosts: 0, revenue: 0 };
    const net = f.land + f.build + f.saleCosts + f.revenue;
    cum += net;
    peak = Math.min(peak, cum);
    months.push({ month: m, label: addMonths(i.startMonth, m), ...f, net, cumulative: cum });
  }
  let payback: number | null = null;
  for (let m = months.length - 1; m >= 0; m--) {
    if (months[m].cumulative < -0.5) break;
    payback = m;
  }

  const total = landPrice + acquisition + hard + soft + contingency + commission + marketing + saleTax;
  const profit = gdv - total;
  const nets = months.map((x) => x.net);
  return {
    gdv,
    costs: {
      land: landPrice,
      acquisition,
      hard,
      soft,
      contingency,
      commission,
      marketing,
      saleTax,
      total,
    },
    profit,
    profitOnCost: total > 0 ? profit / total : null,
    margin: gdv > 0 ? profit / gdv : null,
    irr: xirrMonthly(nets),
    npv: npvMonthly(nets, i.targets.discountRatePct / 100),
    peakFunding: -peak,
    paybackMonth: payback,
    handoverMonth: handover,
    lastSaleMonth,
    months,
  };
}

function clampPct(x: number): number {
  return Math.min(100, Math.max(0, x));
}

/** NPV of monthly flows at an annual rate (month m discounted by (1+r)^(m/12)). */
export function npvMonthly(flows: number[], annualRate: number): number {
  return flows.reduce((acc, f, m) => acc + f / Math.pow(1 + annualRate, m / 12), 0);
}

/** IRR values are capped here: tiny own-money projects funded by buyers have absurd IRRs. */
export const IRR_CAP = 10; // 1000% a year

/**
 * Annualised IRR of monthly flows (XIRR with month = 1/12 year), capped at
 * IRR_CAP. Null when flows never change sign or the return is below −99%.
 */
export function xirrMonthly(flows: number[]): number | null {
  const hasNeg = flows.some((f) => f < -EPS);
  const hasPos = flows.some((f) => f > EPS);
  if (!hasNeg || !hasPos) return null;
  const f = (r: number) => npvMonthly(flows, r);
  if (f(IRR_CAP) > 0) return IRR_CAP;
  // Scan upward from −99% for the first sign change, then bisect.
  let lo = -0.99;
  let flo = f(lo);
  let hi = lo;
  let found = false;
  for (let r = -0.95; r <= IRR_CAP + 1e-9; r = r < 1 ? r + 0.05 : r + 0.25) {
    const fr = f(r);
    if (flo * fr <= 0) {
      hi = r;
      found = true;
      break;
    }
    lo = r;
    flo = fr;
  }
  if (!found) return null;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (Math.abs(fm) < 1e-7 || hi - lo < 1e-10) return mid;
    if (flo * fm < 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return (lo + hi) / 2;
}

export function applyScenario(i: FeasibilityInputs, a: ScenarioAdjust): FeasibilityInputs {
  return {
    ...i,
    land: { ...i.land },
    build: {
      ...i.build,
      hardCost: i.build.hardCost * (1 + a.costPct / 100),
      durationMonths: i.build.durationMonths + Math.max(0, Math.round(a.delayMonths)),
    },
    sales: {
      ...i.sales,
      avgPrice: i.sales.avgPrice * (1 + a.pricePct / 100),
      unitsPerMonth: Math.max(0.01, i.sales.unitsPerMonth * (1 + a.pacePct / 100)),
    },
    targets: { ...i.targets },
  };
}

export interface ScenarioResult {
  key: ScenarioKey;
  label: string;
  adjust: ScenarioAdjust;
  result: FeasibilityResult;
}

export function runScenarios(i: FeasibilityInputs, sc: Scenarios): ScenarioResult[] {
  return (["downside", "base", "upside"] as ScenarioKey[]).map((key) => ({
    key,
    label: SCENARIO_LABEL[key],
    adjust: sc[key],
    result: computeFeasibility(applyScenario(i, sc[key])),
  }));
}

/** Bisection for the largest x in [lo, hi] where ok(x) holds (ok is monotone: true then false). */
function maxWhere(lo: number, hi: number, ok: (x: number) => boolean): number | null {
  if (!ok(lo)) return null;
  if (ok(hi)) return hi;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid;
    else hi = mid;
    if (hi - lo < 1) break;
  }
  return lo;
}

export interface Breakeven {
  /** Price cut (as a fraction, 0.18 = 18%) at which profit hits zero; null if already loss-making. */
  priceDrop: number | null;
  /** Build cost overrun (fraction) at which profit hits zero. */
  costOverrun: number | null;
  /** Units that must be sold (at the base price) to cover all costs. */
  unitsToCover: number | null;
}

export function breakeven(i: FeasibilityInputs): Breakeven {
  const base = computeFeasibility(i);
  if (base.profit <= 0 || i.sales.avgPrice <= 0) {
    return { priceDrop: null, costOverrun: null, unitsToCover: null };
  }
  const priceOk = (drop: number) =>
    computeFeasibility({ ...i, sales: { ...i.sales, avgPrice: i.sales.avgPrice * (1 - drop) } }).profit >= 0;
  const priceDrop = maxWhereFrac(0, 1, priceOk);
  const costOk = (over: number) =>
    computeFeasibility({ ...i, build: { ...i.build, hardCost: i.build.hardCost * (1 + over) } }).profit >= 0;
  const costOverrun = i.build.hardCost > 0 ? maxWhereFrac(0, 20, costOk) : null;
  // Units to cover: fixed costs / net revenue per unit (after commission, tax, marketing).
  const r = base;
  const fixed = r.costs.land + r.costs.acquisition + r.costs.hard + r.costs.soft + r.costs.contingency;
  const netPerUnit =
    i.sales.avgPrice * (1 - (i.sales.commissionPct + i.sales.saleTaxPct + i.sales.marketingPct) / 100);
  const unitsToCover = netPerUnit > 0 ? fixed / netPerUnit : null;
  return { priceDrop, costOverrun, unitsToCover };
}

function maxWhereFrac(lo: number, hi: number, ok: (x: number) => boolean): number | null {
  if (!ok(lo)) return null;
  if (ok(hi)) return hi;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-5) break;
  }
  return lo;
}

export interface MaxLandBid {
  /** Highest land price that still meets the target IRR (null = target unreachable even with free land). */
  byIrr: number | null;
  /** Highest land price that still meets the target profit on cost. */
  byProfitOnCost: number | null;
  /** The lower of the two — the bid that meets both targets. */
  bid: number | null;
  binding: "irr" | "profit_on_cost" | null;
}

export function maxLandBid(i: FeasibilityInputs): MaxLandBid {
  const ceiling = Math.max(computeFeasibility(i).gdv, 1);
  const withLand = (price: number) => computeFeasibility({ ...i, land: { ...i.land, price } });
  const irrTarget = i.targets.targetIrrPct / 100;
  const pocTarget = i.targets.targetProfitOnCostPct / 100;
  const byIrr = maxWhere(0, ceiling, (p) => {
    const r = withLand(p);
    // No IRR + profit + never short of cash = buyers fund everything: target met.
    if (r.irr === null) return r.profit > 0 && r.peakFunding <= 0.5;
    return r.irr >= irrTarget;
  });
  const byProfitOnCost = maxWhere(0, ceiling, (p) => {
    const poc = withLand(p).profitOnCost;
    return poc !== null && poc >= pocTarget;
  });
  let bid: number | null = null;
  let binding: MaxLandBid["binding"] = null;
  if (byIrr !== null && byProfitOnCost !== null) {
    bid = Math.min(byIrr, byProfitOnCost);
    binding = byIrr <= byProfitOnCost ? "irr" : "profit_on_cost";
  }
  return { byIrr, byProfitOnCost, bid, binding };
}

export type GridMetric = "irr" | "profitOnCost" | "profit";

export const GRID_STEPS = [-10, -5, 0, 5, 10];

export interface SensitivityGrid {
  priceSteps: number[];
  costSteps: number[];
  /** cells[priceIdx][costIdx] */
  cells: { irr: number | null; profitOnCost: number | null; profit: number }[][];
}

/** Sale price change (rows) × build cost change (columns). */
export function sensitivityGrid(i: FeasibilityInputs, steps: number[] = GRID_STEPS): SensitivityGrid {
  const cells = steps.map((p) =>
    steps.map((c) => {
      const r = computeFeasibility(applyScenario(i, { pricePct: p, costPct: c, pacePct: 0, delayMonths: 0 }));
      return { irr: r.irr, profitOnCost: r.profitOnCost, profit: r.profit };
    }),
  );
  return { priceSteps: steps, costSteps: steps, cells };
}

/** Frozen numbers shown to investors when a model is published. */
export interface PublishedSnapshot {
  publishedAt: string;
  modelName: string;
  startMonth: string;
  handoverLabel: string;
  units: number;
  scenarios: {
    key: ScenarioKey;
    label: string;
    adjust: ScenarioAdjust;
    gdv: number;
    totalCost: number;
    profit: number;
    irr: number | null;
    profitOnCost: number | null;
    margin: number | null;
    peakFunding: number;
  }[];
}

export function buildSnapshot(
  name: string,
  i: FeasibilityInputs,
  sc: Scenarios,
  now: Date,
): PublishedSnapshot {
  const runs = runScenarios(i, sc);
  const base = runs.find((r) => r.key === "base")!.result;
  return {
    publishedAt: now.toISOString(),
    modelName: name,
    startMonth: i.startMonth,
    handoverLabel: addMonths(i.startMonth, base.handoverMonth),
    units: i.sales.units,
    scenarios: runs.map((r) => ({
      key: r.key,
      label: r.label,
      adjust: r.adjust,
      gdv: round(r.result.gdv),
      totalCost: round(r.result.costs.total),
      profit: round(r.result.profit),
      irr: r.result.irr,
      profitOnCost: r.result.profitOnCost,
      margin: r.result.margin,
      peakFunding: round(r.result.peakFunding),
    })),
  };
}

function round(x: number): number {
  return Math.round(x);
}

export function fmtPct(x: number | null, digits = 1): string {
  if (x === null || !Number.isFinite(x)) return "—";
  if (x >= IRR_CAP) return "> 1000%";
  return `${(x * 100).toFixed(digits)}%`;
}

export function fmtUsd(x: number | null): string {
  if (x === null || !Number.isFinite(x)) return "—";
  const sign = x < 0 ? "−" : "";
  const a = Math.abs(x);
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(2)}M`;
  if (a >= 10_000) return `${sign}$${Math.round(a / 1000)}K`;
  return `${sign}$${Math.round(a).toLocaleString("en-US")}`;
}
