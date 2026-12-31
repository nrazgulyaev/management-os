import { expenseTypeName } from "@/features/expenses/expense-types";
import { monthName } from "@/features/finance/month-pure";
import { formatMoneyMinor, fractionDigits } from "@/lib/money";
import { UTILITY, type ItemCharge, type ItemSource, type Serves, type Split, type Utility } from "./kinds";
import { jobsInWords } from "@/features/finance/salary-line-pure";
import type { Membership, OwnStay } from "@/features/villa-pools/pure";
import { daysWithin, dueIn, includedCleanings } from "./norm-pure";
import { poolPaying, splitCleanings } from "./who-pays-pure";

/**
 * The bills of one complex for one month, out of what is recorded. No I/O: the page shows
 * the same result that is saved when the bills are issued.
 */

export interface BillVilla {
  id: string;
  code: string;
  name: string | null;
  areaSqm: number | null;
  /** Null = nobody has recorded them. */
  acUnits: number | null;
  /** While the villa is rented in a pool, the pool pays for what is beyond the charge. */
  memberships: Membership[];
  /** While its owner lives there, the villa pays, also in a pool. */
  stays: OwnStay[];
  from: string | null;
  to: string | null;
  /** Days it was cleaned on. */
  cleanings: string[];
}

export interface BillItem {
  id: string;
  name: string;
  source: ItemSource;
  staffId: string | null;
  expenseTypes: string[];
  meterUtility: Utility | null;
  meterServes: Serves | null;
  amountMinor: bigint | null;
  split: Split;
  sharePercent: number;
  everyMonths: number;
  firstMonth: string | null;
  charge: ItemCharge;
  extraVillaIds: string[];
}

export interface BillMeter {
  id: string;
  villaId: string | null;
  serves: Serves;
  utility: Utility;
  label: string;
  /** Readings at the end of the month before and of this month. */
  start: number | null;
  end: number | null;
}

/** An expense that may be charged through the bill. */
export interface BillCost {
  id: string;
  type: string;
  description: string;
  amountMinor: bigint;
  currency: string;
  /** Null = a shared expense of the complex, or a salary. */
  villaId: string | null;
  staffId: string | null;
}

export interface BillInput {
  month: string;
  currency: string;
  villas: BillVilla[];
  items: BillItem[];
  meters: BillMeter[];
  prices: Partial<Record<Utility, bigint>>;
  costs: BillCost[];
  laundry: { villaId: string; date: string; kg: number; inBase: boolean; amountMinor: bigint; currency: string }[];
  corrections: { villaId: string; name: string; amountMinor: bigint; currency: string }[];
  cleaningsPerWeek: number;
  extraCleaningMinor: bigint | null;
  /** Is there a payroll run for the month? Salaries are taken from it. */
  payrollPosted: boolean;
}

export type Section = "service" | "utility" | "extra";
export interface BillLine {
  section: Section;
  category: string;
  name: string;
  detail: string | null;
  amountMinor: bigint;
}
export interface Bill {
  villaId: string;
  code: string;
  areaSqm: number | null;
  areaPercent: number | null;
  cleaningsIncluded: number;
  cleaningsDone: number;
  lines: BillLine[];
  serviceMinor: bigint;
  utilitiesMinor: bigint;
  extrasMinor: bigint;
  totalMinor: bigint;
}
export interface ItemTotal {
  id: string;
  name: string;
  /** What it cost before the share of this complex was taken; null for a price per villa. */
  wholeMinor: bigint | null;
  chargedMinor: bigint;
  how: string;
}
export interface Problem {
  /** stop = the bills cannot be issued until this is settled. */
  level: "stop" | "note";
  text: string;
  fix?: "items" | "prices" | "meters" | "villas" | "payroll" | "expenses";
}
export interface BillResult {
  bills: Bill[];
  items: ItemTotal[];
  totalMinor: bigint;
  problems: Problem[];
  /** Expenses the bills charge, and how much of each. */
  covered: { expenseId: string; chargedMinor: bigint }[];
  /** Shared expenses no item takes: they stay in the owner statements as before. */
  outside: BillCost[];
}

/** `2 of 3` → names, at most three. */
const few = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));
const num = (n: number, digits = 2) => n.toLocaleString("en-US", { maximumFractionDigits: digits });

/** The part of an amount, rounded to the minor unit. */
export function partOf(amountMinor: bigint, percent: number): bigint {
  const scaled = amountMinor * BigInt(Math.round(percent * 1000));
  const half = scaled < 0n ? -50_000n : 50_000n;
  return (scaled + half) / 100_000n;
}

/** Units used times the price of one, rounded to the minor unit. Meters are read to three decimals. */
export function usedCost(units: number, priceMinor: bigint): bigint {
  return (BigInt(Math.round(units * 1000)) * priceMinor + 500n) / 1000n;
}

/**
 * Splits exactly: the parts always add up to the whole. In rupiah every part is a whole
 * rupiah, and what rounding leaves goes one by one to the largest fractions.
 */
export function splitExactly(amountMinor: bigint, weights: bigint[], currency: string): bigint[] {
  const total = weights.reduce((s, w) => s + w, 0n);
  if (total <= 0n || amountMinor === 0n) return weights.map(() => 0n);
  const sign = amountMinor < 0n ? -1n : 1n;
  const abs = amountMinor * sign;
  const step = 10n ** BigInt(2 - fractionDigits(currency));
  const steps = abs / step;
  const parts = weights.map((w) => (steps * w) / total);
  let left = steps - parts.reduce((s, p) => s + p, 0n);
  const order = weights
    .map((w, i) => ({ i, rest: (steps * w) % total }))
    .filter((o) => weights[o.i]! > 0n)
    .sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1));
  for (let n = 0; left > 0n; n++, left--) parts[order[n % order.length]!.i]! += 1n;
  const out = parts.map((p) => p * step * sign);
  // A cost of 100.50 rupiah: the odd sen goes to the largest share.
  out[order[0]!.i]! += (abs % step) * sign;
  return out;
}

export function computeBills(input: BillInput): BillResult {
  const { month, currency, prices } = input;
  const money = (minor: bigint) => formatMoneyMinor(minor, currency);
  const problems: Problem[] = [];
  const stop = (text: string, fix?: Problem["fix"]) => problems.push({ level: "stop", text, fix });
  const note = (text: string, fix?: Problem["fix"]) => problems.push({ level: "note", text, fix });

  const villas = input.villas.map((v) => ({ ...v, days: daysWithin(month, v.from, v.to) })).filter((v) => v.days > 0);
  const lines = new Map<string, BillLine[]>(villas.map((v) => [v.id, []]));
  const put = (villaId: string, line: BillLine) => {
    if (line.amountMinor !== 0n) lines.get(villaId)?.push(line);
  };
  const items: ItemTotal[] = [];
  const covered = new Map<string, bigint>();
  const cover = (c: BillCost, chargedMinor: bigint) => covered.set(c.id, chargedMinor);
  const costs = input.costs.filter((c) => c.currency === currency);

  const active = input.items.filter((i) => i.charge !== "off" && dueIn(month, i.everyMonths, i.firstMonth));
  if (villas.length === 0) stop("No villa of this complex pays the service charge in this month.", "villas");
  if (!input.items.some((i) => i.charge === "included")) stop("Nothing is in the service charge yet. Add what it covers.", "items");

  // Half a month weighs half. In hundredths of a square metre, so nothing is lost.
  const equalWeights = villas.map((v) => BigInt(v.days));
  const areaWeights = villas.map((v) => BigInt(Math.round((v.areaSqm ?? 0) * 100)) * BigInt(v.days));
  const areaTotal = areaWeights.reduce((s, w) => s + w, 0n);
  const noArea = villas.filter((v) => !v.areaSqm);
  const percentOf = (i: number) => (areaTotal > 0n && noArea.length === 0 ? Number((areaWeights[i]! * 1_000_000n) / areaTotal) / 10_000 : null);
  const wholeArea = villas.reduce((s, v) => s + (v.areaSqm ?? 0), 0);
  let areaNeeded = false;

  const share = (item: BillItem, wholeMinor: bigint, how: string) => {
    const mine = partOf(wholeMinor, item.sharePercent);
    const byArea = item.split === "area";
    if (byArea) areaNeeded = true;
    const parts = splitExactly(mine, byArea ? areaWeights : equalWeights, currency);
    const partly = item.sharePercent < 100 ? `, ${num(item.sharePercent, 3)}% of it here` : "";
    villas.forEach((v, i) => {
      const rule = byArea ? `${num(v.areaSqm ?? 0)} of ${num(wholeArea)} m²` : `1 of ${villas.length} villas`;
      const days = v.days < daysWithin(month, null, null) ? `, ${v.days} days` : "";
      put(v.id, { section: "service", category: item.source === "staff" ? SALARY : "service_charge", name: item.name, detail: `${money(mine)} for the complex, ${rule}${days}`, amountMinor: parts[i]! });
    });
    items.push({ id: item.id, name: item.name, wholeMinor, chargedMinor: mine, how: `${how}${partly}` });
    return mine;
  };

  const used = (m: BillMeter): number | null => (m.start === null || m.end === null || m.end < m.start ? null : m.end - m.start);
  const unread = new Set<string>();
  const unpriced = new Set<Utility>();
  /** Units and their cost, or null with the reason noted. */
  const meterCost = (m: BillMeter): { units: number; minor: bigint } | null => {
    const units = used(m);
    if (units === null) {
      unread.add(m.label);
      return null;
    }
    const price = prices[m.utility];
    if (!price) {
      if (units > 0) unpriced.add(m.utility);
      return null;
    }
    return { units, minor: usedCost(units, price) };
  };

  // Salaries -----------------------------------------------------------------
  const staffItems = active.filter((i) => i.source === "staff");
  if (staffItems.length > 0 && !input.payrollPosted) {
    stop(`Post the payroll for ${monthName(month)} first: the salaries are taken from it.`, "payroll");
  }
  for (const item of staffItems) {
    const mine = costs.filter((c) => c.staffId === item.staffId);
    const whole = mine.reduce((s, c) => s + c.amountMinor, 0n);
    if (input.payrollPosted && whole === 0n) note(`${item.name}: nothing in the payroll for this month.`, "payroll");
    share(item, whole, "Salary with the company's contributions, from payroll");
    for (const c of mine) cover(c, partOf(c.amountMinor, item.sharePercent));
  }

  // Meters of the complex ------------------------------------------------------
  for (const item of active.filter((i) => i.source === "meter")) {
    const mine = input.meters.filter((m) => !m.villaId && m.utility === item.meterUtility && m.serves === item.meterServes);
    const what = UTILITY[item.meterUtility!];
    if (mine.length === 0) {
      stop(`${item.name}: there is no such meter yet. Add it, or take the item out of the charge.`, "meters");
      continue;
    }
    const read = mine.map(meterCost).filter((x) => x !== null);
    const units = read.reduce((s, r) => s + r.units, 0);
    share(item, read.reduce((s, r) => s + r.minor, 0n), `${num(units, 3)} ${what.unit} × ${prices[item.meterUtility!] ? money(prices[item.meterUtility!]!) : "no price"}`);
  }

  // Shared expenses ------------------------------------------------------------
  // The supplier's bill for what is charged by a meter or by weight is not charged again.
  const shared = costs.filter((c) => !c.villaId && !c.staffId);
  const metered = new Set<string>(active.filter((i) => i.source === "meter").map((i) => i.meterUtility!));
  const laundry = input.laundry.filter((l) => l.currency === currency && lines.has(l.villaId));
  if (laundry.length > 0) metered.add("laundry");
  for (const c of shared) if (metered.has(c.type)) cover(c, c.amountMinor);
  const costItems = active.filter((i) => i.source === "costs").sort((a, b) => Number(a.expenseTypes.length === 0) - Number(b.expenseTypes.length === 0));
  for (const item of costItems) {
    const mine = shared.filter((c) => !covered.has(c.id) && (item.expenseTypes.length === 0 || item.expenseTypes.includes(c.type)));
    share(item, mine.reduce((s, c) => s + c.amountMinor, 0n), mine.length === 0 ? "No expenses this month" : `${mine.length} ${mine.length === 1 ? "expense" : "expenses"}: ${few([...new Set(mine.map((c) => expenseTypeName(c.type)))])}`);
    for (const c of mine) cover(c, partOf(c.amountMinor, item.sharePercent));
  }
  // A shared salary that is not an item stays outside too.
  const outside = costs.filter((c) => !c.villaId && !covered.has(c.id));

  // Prices set by hand ---------------------------------------------------------
  for (const item of active.filter((i) => i.source === "fixed")) share(item, item.amountMinor ?? 0n, "A set amount");
  const noAc = new Set<string>();
  for (const item of active.filter((i) => i.source === "per_villa" || i.source === "per_ac")) {
    const price = item.amountMinor ?? 0n;
    const extra = item.charge === "extra";
    let charged = 0n;
    let units = 0;
    for (const v of villas) {
      if (extra && !item.extraVillaIds.includes(v.id)) continue;
      if (item.source === "per_ac" && v.acUnits === null) {
        noAc.add(v.code);
        continue;
      }
      const n = item.source === "per_ac" ? v.acUnits! : 1;
      const amountMinor = price * BigInt(n);
      units += n;
      charged += amountMinor;
      put(v.id, {
        section: extra ? "extra" : "service",
        category: extra ? "extra_service" : "service_charge",
        name: item.name,
        detail: item.source === "per_ac" ? `${n} ${n === 1 ? "unit" : "units"} × ${money(price)}` : null,
        amountMinor,
      });
    }
    if (extra && units === 0) continue;
    items.push({ id: item.id, name: item.name, wholeMinor: null, chargedMinor: charged, how: `${num(units)} ${item.source === "per_ac" ? "AC units" : units === 1 ? "villa" : "villas"} × ${money(price)}${extra ? ", paid extra" : ""}` });
  }

  // What each villa used ---------------------------------------------------------
  for (const v of villas) {
    for (const m of input.meters.filter((m) => m.villaId === v.id)) {
      const cost = meterCost(m);
      if (!cost) continue;
      const u = UTILITY[m.utility];
      put(v.id, { section: "utility", category: m.utility, name: u.name, detail: `${num(m.start!, 3)} → ${num(m.end!, 3)}, ${num(cost.units, 3)} ${u.unit} × ${money(prices[m.utility]!)}`, amountMinor: cost.minor });
      for (const c of costs) if (c.villaId === v.id && c.type === m.utility) cover(c, c.amountMinor);
    }
    const washed = laundry.filter((l) => l.villaId === v.id);
    for (const inBase of [true, false]) {
      // The pool divides what is beyond the base between its villas.
      const loads = washed.filter((l) => l.inBase === inBase && (inBase || !poolPaying(v.memberships, v.stays, v.id, l.date)));
      const kg = loads.reduce((s, l) => s + l.kg, 0);
      put(v.id, {
        section: inBase ? "service" : "extra",
        category: inBase ? "service_charge" : "laundry",
        name: inBase ? "Laundry of the included cleanings" : "Extra laundry",
        detail: `${num(kg)} kg, ${loads.length} ${loads.length === 1 ? "load" : "loads"}`,
        amountMinor: loads.reduce((s, l) => s + l.amountMinor, 0n),
      });
    }
    if (washed.length > 0) for (const c of costs) if (c.villaId === v.id && c.type === "laundry") cover(c, c.amountMinor);
  }
  const baseLaundry = laundry.filter((l) => l.inBase);
  if (baseLaundry.length > 0) {
    items.push({ id: "laundry", name: "Laundry of the included cleanings", wholeMinor: null, chargedMinor: baseLaundry.reduce((s, l) => s + l.amountMinor, 0n), how: `${num(baseLaundry.reduce((s, l) => s + l.kg, 0))} kg, each villa pays for its own` });
  }

  // Cleanings beyond the included number -------------------------------------------
  const uncharged: string[] = [];
  for (const v of villas) {
    const { own, pools } = splitCleanings({ ...v, villaId: v.id, month, perWeek: input.cleaningsPerWeek });
    if (own.extra === 0) continue;
    const detail =
      pools.size === 0 ? `${v.cleanings.length} done, ${includedFor(v.days)} included`
      : own.inStay === own.done ? `${own.done} during the owner's stay, ${own.done - own.extra} of them included`
      : `${own.done} outside the rental pool, ${own.done - own.extra} of them included`;
    if (input.extraCleaningMinor === null) uncharged.push(v.code);
    else put(v.id, { section: "extra", category: "cleaning", name: "Extra cleanings", detail: `${detail}, ${own.extra} × ${money(input.extraCleaningMinor)}`, amountMinor: BigInt(own.extra) * input.extraCleaningMinor });
  }
  function includedFor(days: number) {
    const all = daysWithin(month, null, null);
    return days === all ? includedCleanings(input.cleaningsPerWeek, month) : Math.max(0, Math.ceil((input.cleaningsPerWeek * days) / 7 - 1e-9));
  }
  for (const c of input.corrections) {
    if (c.currency === currency) put(c.villaId, { section: "extra", category: "correction", name: c.name, detail: null, amountMinor: c.amountMinor });
  }

  // What stands in the way ----------------------------------------------------------
  if (areaNeeded && noArea.length > 0) stop(`Enter the built area of ${few(noArea.map((v) => v.code))}: the charge is split by square metres.`, "villas");
  if (unread.size > 0) stop(`No reading for ${monthName(month)}: ${few([...unread])}.`, "meters");
  if (unpriced.size > 0) stop(`Set the price of ${[...unpriced].map((u) => UTILITY[u].name.toLowerCase()).join(" and ")} per unit.`, "prices");
  if (noAc.size > 0) stop(`Enter how many air conditioners there are in ${few([...noAc])}.`, "villas");
  if (uncharged.length > 0) note(`${few(uncharged)} had more cleanings than the charge includes. Set the price of an extra cleaning to charge them.`, "prices");
  if (outside.length > 0) {
    note(`${outside.length === 1 ? "1 shared expense is" : `${outside.length} shared expenses are`} not in the charge (${money(outside.reduce((s, c) => s + c.amountMinor, 0n))}). ${outside.length === 1 ? "It goes" : "They go"} into the owner statements separately.`, "expenses");
  }
  const foreign = [...input.costs, ...input.laundry, ...input.corrections].filter((c) => c.currency !== currency);
  if (foreign.length > 0) stop(`${foreign.length === 1 ? "1 record is" : `${foreign.length} records are`} not in ${currency}. Enter ${foreign.length === 1 ? "it" : "them"} in ${currency} to bill ${foreign.length === 1 ? "it" : "them"}.`, "expenses");

  const sum = (list: BillLine[], section?: Section) => list.reduce((s, l) => (!section || l.section === section ? s + l.amountMinor : s), 0n);
  const bills = villas.map((v, i): Bill => {
    const own = [...lines.get(v.id)!].sort((a, b) => ORDER[a.section] - ORDER[b.section]);
    return {
      villaId: v.id, code: v.code, areaSqm: v.areaSqm, areaPercent: percentOf(i), cleaningsIncluded: includedFor(v.days), cleaningsDone: v.cleanings.length, lines: own,
      serviceMinor: sum(own, "service"), utilitiesMinor: sum(own, "utility"), extrasMinor: sum(own, "extra"), totalMinor: sum(own),
    };
  });
  return { bills, items, totalMinor: bills.reduce((s, b) => s + b.totalMinor, 0n), problems, covered: [...covered].map(([expenseId, chargedMinor]) => ({ expenseId, chargedMinor })), outside };
}
const ORDER: Record<Section, number> = { service: 0, utility: 1, extra: 2 };

/** The kind of a line that is somebody's pay. Bills issued before it existed are told apart by the item. */
export const SALARY = "salary";
export const SALARIES = "Salaries";

/** The bill as its owner gets it: the jobs, and one amount for all salaries. */
export function linesForOwner(lines: BillLine[], complexMinor: bigint, currency: string): BillLine[] {
  const pay = lines.filter((l) => l.category === SALARY);
  if (pay.length === 0) return lines;
  const one: BillLine = {
    section: "service", category: SALARY, name: SALARIES,
    detail: `${jobsInWords(pay.map((l) => l.name))}. ${formatMoneyMinor(complexMinor, currency)} for the complex, with the company's contributions`,
    amountMinor: pay.reduce((s, l) => s + l.amountMinor, 0n),
  };
  return lines.flatMap((l) => (l === pay[0] ? [one] : l.category === SALARY ? [] : [l]));
}

/** The bill as lines of the owner's statement: one for the charge, one per kind of the rest. */
export function statementGroups(lines: { section: string; category: string; name: string; amountMinor: bigint }[]) {
  const groups = new Map<string, { category: string; name: string; amountMinor: bigint }>();
  for (const l of lines) {
    const key = l.section === "service" ? "service" : `${l.section}:${l.category}:${l.name}`;
    const g = groups.get(key);
    if (g) g.amountMinor += l.amountMinor;
    else groups.set(key, { category: l.section === "service" ? "service_charge" : l.category, name: l.section === "service" ? "Service charge" : l.name, amountMinor: l.amountMinor });
  }
  return [...groups.values()].filter((g) => g.amountMinor !== 0n);
}
