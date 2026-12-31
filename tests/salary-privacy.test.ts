import assert from "node:assert/strict";
import test from "node:test";
import { isSalary, jobsInWords, salariesAsOneLine } from "../src/features/finance/salary-line-pure";
import { bearerOf, costByPayer, paidBy, payerOf, payerProblem } from "../src/features/payroll/payer-pure";
import { linesForOwner, statementGroups, type BillLine } from "../src/features/service-charge/bill-pure";
import { madeOf } from "../src/features/service-charge/made-of-pure";

const line = (category: string, description: string, amountMinor: bigint) => ({ id: description, category, description, amountMinor });

test("a statement has one line for all salaries, without names, and the same sum", () => {
  const lines = [
    line("repair", "Pump", -5n),
    line("staff_allocation", "staff_allocation · Payroll · Wayan Adi · Guard · November 2026", -100n),
    line("staff_allocation (shared)", "staff_allocation (shared) · Payroll · Made · Cleaner · November 2026", -40n),
    line("staff_allocation", "Shared · THR · Made · Cleaner · Idul Fitri 2026", -7n),
    line("staff_allocation (pool)", "Pool, 1/2 of Payroll · Ketut · Cleaner · November 2026", -30n),
    line("electricity", "Meter", -3n),
  ];
  const out = salariesAsOneLine(lines, "amountMinor");
  assert.deepEqual(out.map((l) => [l.description, l.amountMinor]), [["Pump", -5n], ["Salaries: Guard, Cleaner × 2", -177n], ["Meter", -3n]]);
  assert.deepEqual(salariesAsOneLine(out, "amountMinor"), out);
  assert.equal(out.reduce((s, l) => s + l.amountMinor, 0n), lines.reduce((s, l) => s + l.amountMinor, 0n));
});

test("a salary line written in another way loses its text too", () => {
  assert.equal(salariesAsOneLine([line("staff_allocation", "Wayan Demo - November 2026", -9n)], "amountMinor")[0]!.description, "Salaries");
  assert.ok(isSalary("Salaries") && isSalary("Payroll") && !isSalary("repair"));
  assert.equal(jobsInWords(["Cleaner", "Guard", "Cleaner 2"]), "Cleaner × 2, Guard");
});

test("the owner's bill has the jobs and one amount, the statement one service charge", () => {
  const l = (category: string, name: string, amountMinor: bigint): BillLine => ({ section: "service", category, name, detail: "IDR 4,000,000 for the complex", amountMinor });
  const lines = [l("salary", "Guard", 500n), l("salary", "Cleaner", 300n), l("service_charge", "Repairs", 20n)];
  const out = linesForOwner(lines, 100000n, "IDR");
  assert.deepEqual(out.map((x) => [x.name, x.amountMinor]), [["Salaries", 800n], ["Repairs", 20n]]);
  assert.match(out[0]!.detail!, /^Guard, Cleaner\. IDR.1,000 for the complex/);
  assert.deepEqual(statementGroups(lines), [{ category: "service_charge", name: "Service charge", amountMinor: 820n }]);
});

test("the list for the owner names the jobs without the pay of each", () => {
  const item = (name: string) => ({ id: name, name, source: "staff" as const, staffId: name, expenseTypes: [], meterUtility: null, meterServes: null, amountMinor: null, split: "area" as const, sharePercent: 100, everyMonths: 1, firstMonth: null, charge: "included" as const, extraVillaIds: [] });
  const made = madeOf({ currency: "IDR", items: [item("Guard"), item("Cleaner"), item("Cleaner 2")], prices: {}, cleaningsPerWeek: 0, extraCleaningMinor: null, laundryKgMinor: null, forOwner: true, billed: [{ section: "service", name: "Salaries", amountMinor: 800n }] });
  assert.equal(made.groups.length, 1);
  assert.equal(made.groups[0]!.totalMinor, 800n);
  assert.deepEqual(made.groups[0]!.lines, [{ name: "Guard", how: "", amountMinor: null }, { name: "Cleaner", how: "2 people", amountMinor: null }]);
});

test("who pays for a person", () => {
  const a = { projectId: "a", name: "Canggu Bay", percent: 100 };
  assert.equal(bearerOf("service_charge"), "management");
  assert.equal(payerOf("management", [a]), "service_charge");
  assert.equal(payerOf("owner", []), "owner");
  assert.equal(paidBy("management", []), "Our company");
  assert.equal(paidBy("management", [a]), "Service Charge of Canggu Bay");
  assert.equal(paidBy("management", [{ ...a, percent: 60 }, { projectId: "b", name: "Ubud", percent: 25 }]), "Service Charge: Canggu Bay 60%, Ubud 25%, our company 15%");
  assert.equal(payerProblem("management", "salaried", []), null);
  assert.equal(payerProblem("service_charge", "salaried", [a]), null);
  assert.match(payerProblem("service_charge", "salaried", [])!, /Choose the complex/);
  assert.match(payerProblem("service_charge", "salaried", [a, { ...a, projectId: "b", percent: 1 }])!, /101%/);
  assert.match(payerProblem("service_charge", "salaried", [{ ...a, percent: 0 }])!, /what part/);
  assert.match(payerProblem("service_charge", "per_service", [a])!, /by job/);
  const cost = costByPayer([{ id: "1", costBearer: "management", monthlyCostMinor: 1000n }, { id: "2", costBearer: "owner", monthlyCostMinor: 50n }], new Map([["1", [{ ...a, percent: 60 }]]]));
  assert.deepEqual(cost, { serviceCharge: 600n, company: 400n, owners: 50n });
});
