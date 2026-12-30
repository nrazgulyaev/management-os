/** THR (Permenaker 6/2016), BPJS per person and amounts typed over the calculated ones. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { monthsWorked, nextHoliday, payBy, thrDue } from "../src/features/payroll/thr-pure";
import { readAmount, readEdits, salarySlip, splitCost, thrSlip, type Member } from "../src/features/payroll/month-pure";
import { DEFAULT_STATUTORY_SETTINGS } from "../src/features/payroll/statutory";

const r = (rupiah: number) => BigInt(rupiah) * 100n;
const on = { ...DEFAULT_STATUTORY_SETTINGS, statutoryEnabled: true };
const wayan: Member = {
  id: "w", name: "Wayan", role: "Housekeeper", compMode: "salaried", costBearer: "owner", currency: "IDR", monthMinor: r(6_000_000),
  hiredOn: "2024-01-10", endedOn: null, statutoryEnabled: true, bpjsHealth: true, bpjsWork: true, bpjsPension: true, ptkpStatus: "TK/0", noNpwp: false,
  targets: [{ villaId: null, projectId: null, scope: "company", weight: 1 }],
};

test("THR is a month's pay after a year and a share of it by whole months before that", () => {
  const month = r(6_000_000);
  assert.deepEqual(thrDue(month, "2026-03-08", null, "2027-03-08"), { amountMinor: month, months: 12, reason: "full" });
  assert.deepEqual(thrDue(month, "2026-03-09", null, "2027-03-08"), { amountMinor: r(5_500_000), months: 11, reason: "part" });
  assert.equal(thrDue(month, "2027-02-08", null, "2027-03-08").amountMinor, r(500_000));
  assert.equal(thrDue(month, "2027-02-09", null, "2027-03-08").reason, "too_new");
  assert.equal(thrDue(month, null, null, "2027-03-08").reason, "no_start");
  assert.deepEqual(thrDue(month, "2020-01-01", "2027-03-01", "2027-03-08"), { amountMinor: 0n, months: 0, reason: "left" });
  assert.equal(monthsWorked("2026-01-31", "2026-02-28"), 1);
});

test("the next holiday, its last day to pay, and dates nobody has entered", () => {
  assert.deepEqual(nextHoliday("nyepi", "2026-12-30"), { holiday: "nyepi", year: 2027, date: "2027-03-08" });
  assert.equal(payBy("2027-03-08"), "2027-03-01");
  assert.equal(nextHoliday("natal", "2026-12-30").date, "2026-12-25");
  assert.equal(nextHoliday("natal", "2027-01-25").date, "2027-12-25");
  assert.deepEqual(nextHoliday("nyepi", "2027-06-01"), { holiday: "nyepi", year: 2028, date: null });
  assert.deepEqual(nextHoliday("nyepi", "2028-06-01"), { holiday: "nyepi", year: 2028, date: null });
  assert.equal(nextHoliday("nyepi", "2027-06-01", { "nyepi-2028": "2028-03-26" }).date, "2028-03-26");
});

test("a changed salary moves the contributions; a changed contribution stays as typed", () => {
  const s = salarySlip(wayan, "2027-04-01", on, { gross: r(10_000_000), employeeJp: 0n })!;
  assert.equal(s.calculated.gross, r(6_000_000));
  assert.equal(s.amounts.employerJht, r(370_000));
  assert.equal(s.calculated.employeeJp, r(100_000));
  assert.equal(s.amounts.employeeJp, 0n);
  assert.deepEqual(s.edited, ["gross", "employeeJp"]);
  assert.equal(s.netMinor, r(10_000_000) - r(200_000) - r(100_000) - s.amounts.pph21);
  assert.equal(s.costMinor, r(10_000_000) + s.employerMinor);
});

test("programmes a person is not in cost nothing, and health is never counted below the lowest wage", () => {
  const low = { ...wayan, monthMinor: r(4_000_000), bpjsPension: false, bpjsWork: false };
  const s = salarySlip(low, "2027-04-01", { ...on, kesehatanFloorMinor: r(4_900_000) })!;
  assert.equal(s.amounts.employerKesehatan, r(196_000));
  assert.equal(s.amounts.employeeKesehatan, r(49_000));
  assert.equal(s.employerMinor, r(196_000));
});

test("THR carries no BPJS, and tax of the month is the same whichever is posted first", () => {
  const alone = salarySlip(wayan, "2027-03-01", on)!;
  const thr = thrSlip(wayan, "2027-03-08", on, {}, null, alone);
  assert.equal(thr.employerMinor + thr.employeeMinor, 0n);
  assert.equal(thr.amounts.gross, r(6_000_000));
  const after = salarySlip(wayan, "2027-03-01", on, {}, null, { grossMinor: thr.amounts.gross, pph21Minor: thr.amounts.pph21 })!;
  assert.equal(after.amounts.pph21, alone.amounts.pph21);
  // 6,000,000 + 14,400 + 18,000 + 240,000 of employer contributions + THR = 12,272,400: TER A, 4%.
  assert.equal(after.amounts.pph21 + thr.amounts.pph21, r(490_896));
});

test("without BPJS the slip is the plain salary, in any currency", () => {
  const s = salarySlip({ ...wayan, currency: "USD" }, "2027-04-01", on)!;
  assert.equal(s.netMinor, s.costMinor);
  assert.equal(salarySlip({ ...wayan, endedOn: "2027-03-31" }, "2027-04-01", on), null);
});

test("a cost split between villas adds up to the last sen", () => {
  const t = (weight: number) => ({ villaId: "v", projectId: null, scope: "villa" as const, weight });
  const parts = splitCost(100n, [t(1), t(1), t(1)]).map((p) => p.amountMinor);
  assert.equal(parts.reduce((a, b) => a + b, 0n), 100n);
  assert.deepEqual(splitCost(300n, [t(1), t(2)]).map((p) => p.amountMinor), [100n, 200n]);
});

test("amounts are read the Indonesian and the English way", () => {
  for (const [text, minor] of [["4.900.000", r(4_900_000)], ["4,900,000", r(4_900_000)], ["296.000", r(296_000)], ["Rp 296.000,50", r(296_000) + 50n], ["4651719.23", 465171923n], ["0", 0n]] as const) assert.equal(readAmount(text), minor, text);
  for (const bad of ["", "-5", "abc", "1.2.3", "1,23,4"]) assert.equal(readAmount(bad), null, bad);
  assert.deepEqual(readEdits({ gross: "100", pph21: "x", other: "5" }), { gross: 100n });
});
