import { test } from "node:test";
import assert from "node:assert/strict";
import { computeBills, partOf, splitExactly, statementGroups, usedCost, type BillInput, type BillItem, type BillVilla } from "../src/features/service-charge/bill-pure";
import { madeOf, readyForOwners } from "../src/features/service-charge/made-of-pure";
import { daysWithin, dueIn, includedCleanings, monthEnd } from "../src/features/service-charge/norm-pure";

const villa = (id: string, areaSqm: number | null, more: Partial<BillVilla> = {}): BillVilla => ({ id, code: id, name: null, areaSqm, acUnits: 3, memberships: [], stays: [], from: null, to: null, cleanings: [], ...more });
const item = (id: string, source: BillItem["source"], more: Partial<BillItem> = {}): BillItem => ({
  id, name: id, source, staffId: null, expenseTypes: [], meterUtility: null, meterServes: null, amountMinor: null, split: "area", sharePercent: 100, everyMonths: 1, firstMonth: null, charge: "included", extraVillaIds: [], ...more,
});
const input = (more: Partial<BillInput>): BillInput => ({
  month: "2026-12", currency: "IDR", villas: [villa("A", 100), villa("B", 200)], items: [item("fixed", "fixed", { amountMinor: 300_000_00n })], meters: [], prices: {}, costs: [], laundry: [], corrections: [],
  cleaningsPerWeek: 2, extraCleaningMinor: null, payrollPosted: true, ...more,
});
const cost = (id: string, type: string, amountMinor: bigint, more: object = {}) => ({ id, type, description: id, amountMinor, currency: "IDR", villaId: null, staffId: null, ...more });
const total = (r: ReturnType<typeof computeBills>, id: string) => r.bills.find((b) => b.villaId === id)!.totalMinor;
const stops = (r: ReturnType<typeof computeBills>) => r.problems.filter((p) => p.level === "stop").map((p) => p.text);

test("the number of included cleanings is rounded up over the month", () => {
  assert.equal(monthEnd("2028-02"), "2028-02-29");
  assert.equal(includedCleanings(2, "2026-12"), 9);
  assert.equal(includedCleanings(2, "2027-02"), 8);
  assert.equal(includedCleanings(0, "2026-12"), 0);
  assert.equal(daysWithin("2026-12", "2026-12-17", null), 15);
  assert.equal(daysWithin("2026-12", null, "2026-11-30"), 0);
});

test("work done every two months falls on every second month from the first", () => {
  assert.deepEqual(["2026-11", "2026-12", "2027-01", "2027-02"].map((m) => dueIn(m, 2, "2026-12-01")), [false, true, false, true]);
  assert.equal(dueIn("2026-12", 1, null), true);
});

test("parts always add up to the whole and are whole rupiah", () => {
  for (const amount of [1_000_000_00n, 100_01n, 7_00n, -1_000_000_00n, 1n]) {
    const parts = splitExactly(amount, [100n, 100n, 100n, 57n], "IDR");
    assert.equal(parts.reduce((s, p) => s + p, 0n), amount);
  }
  assert.deepEqual(splitExactly(100_00n, [1n, 1n, 1n], "IDR"), [34_00n, 33_00n, 33_00n]);
  assert.deepEqual(splitExactly(100n, [1n, 1n, 1n], "USD"), [34n, 33n, 33n]);
  assert.deepEqual(splitExactly(100n, [0n, 0n], "IDR"), [0n, 0n]);
  assert.equal(partOf(1000n, 33.333), 333n);
  assert.equal(usedCost(12.5, 1444_70n), 18058_75n);
});

test("a cost is split by square metres; a villa that joined in the middle weighs less", () => {
  const r = computeBills(input({}));
  assert.equal(total(r, "A"), 100_000_00n);
  assert.equal(total(r, "B"), 200_000_00n);
  assert.deepEqual(stops(r), []);
  const half = computeBills(input({ month: "2026-11", villas: [villa("A", 100), villa("B", 100, { from: "2026-11-16" })] }));
  assert.equal(total(half, "A"), 200_000_00n);
  assert.equal(total(half, "B"), 100_000_00n);
  const gone = computeBills(input({ villas: [villa("A", 100), villa("B", 100, { to: "2026-11-30" })] }));
  assert.equal(gone.bills.length, 1);
  assert.equal(total(gone, "A"), 300_000_00n);
});

test("nothing is issued while an area is missing, unless the split is equal", () => {
  const villas = [villa("A", 100), villa("B", null)];
  assert.match(stops(computeBills(input({ villas })))[0]!, /built area of B/);
  assert.deepEqual(stops(computeBills(input({ villas, items: [item("f", "fixed", { amountMinor: 100n, split: "equal" })] }))), []);
});

test("a salary comes from payroll, and one person can serve two complexes", () => {
  const items = [item("guard", "staff", { staffId: "s1", sharePercent: 60 })];
  const costs = [cost("jan", "staff_allocation", 5_000_000_00n, { staffId: "s1" }), cost("thr", "staff_allocation", 1_000_000_00n, { staffId: "s1" })];
  const r = computeBills(input({ items, costs }));
  assert.equal(r.totalMinor, 3_600_000_00n);
  assert.deepEqual(r.covered, [{ expenseId: "jan", chargedMinor: 3_000_000_00n }, { expenseId: "thr", chargedMinor: 600_000_00n }]);
  assert.match(stops(computeBills(input({ items, costs: [], payrollPosted: false })))[0]!, /payroll/);
});

test("common meters go into the charge, a villa's own meter goes to that villa", () => {
  const meters = [
    { id: "m1", villaId: null, serves: "common" as const, utility: "electricity" as const, label: "Common", start: 100, end: 400 },
    { id: "m2", villaId: "A", serves: "common" as const, utility: "electricity" as const, label: "A electricity", start: 10, end: 60 },
  ];
  const items = [item("light", "meter", { meterUtility: "electricity", meterServes: "common" })];
  // The supplier's own bills are not charged a second time.
  const costs = [cost("pln", "electricity", 999n), cost("plnA", "electricity", 55n, { villaId: "A" }), cost("plnB", "electricity", 77n, { villaId: "B" })];
  const r = computeBills(input({ items, meters, costs, prices: { electricity: 1500_00n } }));
  assert.equal(r.bills[0]!.serviceMinor, 150_000_00n);
  assert.equal(r.bills[0]!.utilitiesMinor, 75_000_00n);
  assert.equal(r.bills[1]!.utilitiesMinor, 0n);
  assert.deepEqual(r.covered.map((c) => c.expenseId).sort(), ["pln", "plnA"]);
  assert.match(stops(computeBills(input({ items, meters })))[0]!, /price of electricity/);
  assert.match(stops(computeBills(input({ items, meters: [{ ...meters[0]!, end: null }], prices: { electricity: 1n } })))[0]!, /No reading/);
  assert.match(stops(computeBills(input({ items })))[0]!, /no such meter/);
});

test("each shared expense is taken by one item, and what no item takes is named", () => {
  const costs = [cost("roof", "repair", 100_00n), cost("soap", "supplies", 50_00n)];
  const both = computeBills(input({ costs, items: [item("rest", "costs"), item("repairs", "costs", { expenseTypes: ["repair"] })] }));
  assert.equal(both.totalMinor, 150_00n);
  assert.equal(both.items.find((i) => i.id === "repairs")!.chargedMinor, 100_00n);
  assert.equal(both.outside.length, 0);
  const one = computeBills(input({ costs, items: [item("repairs", "costs", { expenseTypes: ["repair"] })] }));
  assert.deepEqual(one.outside.map((c) => c.id), ["soap"]);
  assert.deepEqual(one.covered.map((c) => c.expenseId), ["roof"]);
});

test("air conditioners and mosquitoes: in the charge for all, or extra for those who ordered", () => {
  const villas = [villa("A", 100, { acUnits: 4 }), villa("B", 200, { acUnits: 2 })];
  const ac = { amountMinor: 75_000_00n };
  const all = computeBills(input({ villas, items: [item("ac", "per_ac", ac)] }));
  assert.equal(all.bills[0]!.serviceMinor, 300_000_00n);
  assert.equal(all.bills[1]!.serviceMinor, 150_000_00n);
  const extra = computeBills(input({ villas, items: [item("f", "fixed", { amountMinor: 0n + 3_00n }), item("fog", "per_villa", { amountMinor: 200_000_00n, charge: "extra", extraVillaIds: ["B"] })] }));
  assert.equal(extra.bills[0]!.extrasMinor, 0n);
  assert.equal(extra.bills[1]!.extrasMinor, 200_000_00n);
  assert.match(stops(computeBills(input({ villas: [villa("A", 1, { acUnits: null })], items: [item("ac", "per_ac", ac)] })))[0]!, /air conditioners/);
  assert.equal(computeBills(input({ villas, items: [item("f", "fixed", { amountMinor: 3_00n }), item("ac", "per_ac", { ...ac, everyMonths: 2, firstMonth: "2026-11-01" })] })).totalMinor, 3_00n);
});

const dec = (...n: number[]) => n.map((d) => `2026-12-${String(d).padStart(2, "0")}`);
const eleven = dec(1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21);
const inPool = (villaId: string) => [{ poolId: "p", villaId, from: "2026-01-01", to: null }];
const wash = (villaId: string, date: string) => [{ villaId, date, kg: 10, inBase: true, amountMinor: 100_00n, currency: "IDR" }, { villaId, date, kg: 5, inBase: false, amountMinor: 50_00n, currency: "IDR" }];

test("extra cleanings and extra laundry are charged, except to villas rented in a pool", () => {
  const r = computeBills(input({
    villas: [villa("A", 100, { cleanings: eleven }), villa("B", 100, { cleanings: eleven, memberships: inPool("B") })], items: [item("f", "fixed", { amountMinor: 2_00n })], extraCleaningMinor: 150_000_00n,
    laundry: [...wash("A", "2026-12-14"), ...wash("B", "2026-12-14")],
  }));
  assert.equal(r.bills[0]!.extrasMinor, 300_050_00n);
  assert.match(r.bills[0]!.lines.find((l) => l.category === "cleaning")!.detail!, /^11 done, 9 included, 2 × /);
  assert.equal(r.bills[1]!.extrasMinor, 0n);
  assert.equal(r.bills[0]!.serviceMinor, 101_00n);
  assert.equal(r.bills[1]!.serviceMinor, 101_00n);
});

test("an owner who lives in a pooled villa pays for the extras of the stay", () => {
  const b = villa("B", 100, { cleanings: eleven, memberships: inPool("B"), stays: [{ villaId: "B", from: "2026-12-10", to: "2026-12-15" }] });
  const r = computeBills(input({ villas: [b], extraCleaningMinor: 150_000_00n, laundry: [...wash("B", "2026-12-14"), ...wash("B", "2026-12-20")] }));
  // On the 11th, 13th and 15th; two of them are included.
  assert.equal(r.bills[0]!.extrasMinor, 150_050_00n);
  assert.match(r.bills[0]!.lines.find((l) => l.category === "cleaning")!.detail!, /^3 during the owner's stay, .* 1 × /);
});

test("another currency is never added up", () => {
  assert.match(stops(computeBills(input({ costs: [cost("usd", "repair", 5n, { currency: "USD" })] })))[0]!, /not in IDR/);
});

test("the statement gets one line for the charge and one for each other kind", () => {
  const g = statementGroups([
    { section: "service", category: "service_charge", name: "Guard", amountMinor: 5n },
    { section: "service", category: "service_charge", name: "Water", amountMinor: 7n },
    { section: "utility", category: "electricity", name: "Electricity", amountMinor: 3n },
    { section: "extra", category: "correction", name: "Refund", amountMinor: -2n },
  ]);
  assert.deepEqual(g, [{ category: "service_charge", name: "Service charge", amountMinor: 12n }, { category: "electricity", name: "Electricity", amountMinor: 3n }, { category: "correction", name: "Refund", amountMinor: -2n }]);
});

test("what the charge consists of: people by job, shared meters, own use apart, undecided aside", () => {
  const items = [
    item("Cleaner", "staff", { id: "s1", staffId: "a" }), item("Cleaner", "staff", { id: "s2", staffId: "b" }),
    item("Electricity of common areas", "meter", { meterUtility: "electricity", meterServes: "common" }),
    item("Mosquito treatment", "per_villa", { charge: "off" }),
  ];
  const billed = [
    { section: "service" as const, name: "Cleaner", amountMinor: 100n }, { section: "service" as const, name: "Cleaner", amountMinor: 50n },
    { section: "service" as const, name: "Old item", amountMinor: 7n }, { section: "utility" as const, name: "Electricity", amountMinor: 30n }, { section: "extra" as const, name: "Broken lamp", amountMinor: 5n },
  ];
  const made = madeOf({ currency: "IDR", items, prices: { electricity: 170000n }, cleaningsPerWeek: 2, extraCleaningMinor: null, laundryKgMinor: null, billed });
  assert.deepEqual(made.groups.map((g) => g.title), ["People", "Cleaning and linen", "Electricity and water we share", "Also this month"]);
  assert.equal(made.groups[0]!.lines.length, 1);
  assert.equal(made.groups[0]!.lines[0]!.amountMinor, 150n);
  assert.match(made.groups[0]!.lines[0]!.how, /2 people/);
  assert.deepEqual(made.own.map((l) => [l.name, l.amountMinor]), [["Electricity of the villa", 30n], ["Broken lamp", 5n]]);
  assert.deepEqual(made.undecided, ["Mosquito treatment"]);
  assert.equal(readyForOwners(items, false), true);
  assert.equal(readyForOwners(items.slice(2), false), false);
  // Every billed amount is on the sheet exactly once.
  const shown = [...made.groups.flatMap((g) => g.lines), ...made.own].reduce((s, l) => s + (l.amountMinor ?? 0n), 0n);
  assert.equal(shown, billed.reduce((s, l) => s + l.amountMinor, 0n));
});
