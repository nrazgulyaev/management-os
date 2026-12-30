import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { analyseExpenses, type ExpenseRow } from "../src/features/expenses/analysis-pure";
import { bearerColumns, bearerOf, BEARER_KEYS } from "../src/features/expenses/expense-types";
import { datesUnclear, findVilla, guessSettings, parseSheetLink, planSheet, readAmount, readDate, readType, type SheetVilla } from "../src/features/expenses/sheet-pure";
import { reportCsv, reportWorkbook } from "../src/features/finance-reports/files";
import { movePeriod, periodAt, readPeriod } from "../src/features/finance-reports/period-pure";
import { NO_TERMS, adviserQuestions, dueDate, dueState, leftOf, missingTerms, readNpwp, rulesOf, splitRows, splitTotals, taxOf, type SplitStatement, type TaxDue, type TaxRule } from "../src/features/owner-taxes/pure";
import { readTable } from "../src/features/payout-matching/read-table";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const villas: SheetVilla[] = [
  { id: "v1", projectId: "p1", code: "V-01", name: "Villa Laut" },
  { id: "v10", projectId: "p1", code: "V-10", name: "Villa Bulan" },
];

test("only a Google Sheets address is accepted, with its tab", () => {
  assert.deepEqual(parseSheetLink(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=5#gid=42`), { sheetId: ID, gid: "42" });
  assert.deepEqual(parseSheetLink(` https://docs.google.com/spreadsheets/u/1/d/${ID} `), { sheetId: ID, gid: "0" });
  for (const bad of [`http://docs.google.com/spreadsheets/d/${ID}`, `https://docs.google.com.evil.io/spreadsheets/d/${ID}`, `https://evil.io/spreadsheets/d/${ID}`, "https://docs.google.com/document/d/x", "sheet"]) assert.equal(parseSheetLink(bad), null, bad);
});

test("amounts, dates and kinds as they are written on site", () => {
  assert.equal(readAmount("Rp 1.250.000"), 125000000n);
  assert.equal(readAmount("1,5 jt"), 150000000n);
  assert.equal(readAmount("250rb"), 25000000n);
  assert.equal(readAmount("-250rb"), -25000000n);
  assert.equal(readAmount("soon"), null);
  assert.equal(readDate("5 Agustus 2026", "dmy"), "2026-08-05");
  assert.equal(readDate("5 мая 2026", "dmy"), "2026-05-05");
  assert.equal(readDate("03/04/2026", "dmy"), "2026-04-03");
  assert.equal(readDate("03/04/2026", "mdy"), "2026-03-04");
  assert.equal(readType("", "Token listrik"), "electricity");
  assert.equal(readType("Decor", "flowers"), "decor");
});

test("a villa is matched by code or name, never by a part of another code", () => {
  assert.equal(findVilla("v01", villas)?.id, "v1");
  assert.equal(findVilla("Laut", villas)?.id, "v1");
  assert.equal(findVilla("V-1", villas), null);
});

const table = [
  ["Expenses 2026", "", "", "", ""],
  ["Tanggal", "Keterangan", "Villa", "Kategori", "Jumlah"],
  ["13/11/2026", "Token listrik", "V-01", "Listrik", "500.000"],
  ["", "", "", "", ""],
  ["14/11/2026", "Laundry", "Bulan", "", "100rb"],
  ["14/11/2026", "Laundry", "Bulan", "", "100rb"],
  ["15/11/2026", "Pump", "Villa X", "", "900000"],
  ["16/11/2026", "Office", "", "", "300000"],
  ["bad", "Rope", "V-01", "", "1000"],
  ["", "Total", "", "", "2.400.000"],
];

test("a sheet becomes lines, with every row that is not taken explained", () => {
  const s = guessSettings(table, null);
  assert.deepEqual(s.columns, { date: 0, description: 1, villa: 2, type: 3, amount: 4 });
  const plan = planSheet(table, s, villas, ["p1"]);
  assert.deepEqual(plan.lines.map((l) => [l.rowNo, l.date, l.amountMinor, l.type, l.villaId]), [
    [3, "2026-11-13", 50000000n, "electricity", "v1"],
    [5, "2026-11-14", 10000000n, "laundry", "v10"],
    [6, "2026-11-14", 10000000n, "laundry", "v10"],
  ]);
  assert.equal(new Set(plan.lines.map((l) => l.identity)).size, 3, "two equal costs both count");
  assert.deepEqual(plan.problems.map((p) => p.rowNo), [7, 9]);
  assert.deepEqual(plan.unknownVillas, ["Villa X"]);
  assert.equal(plan.skipped, 2);

  const more = planSheet(table, { ...s, noVilla: "company:p1", villaNames: { "Villa X": "v1" } }, villas, ["p1"]);
  assert.equal(more.lines.length, 5);
  assert.deepEqual(more.lines.filter((l) => l.bearer === "company").map((l) => [l.villaId, l.projectId]), [[null, "p1"]]);
  assert.equal(more.lines[0]!.identity, plan.lines[0]!.identity, "the settings do not change what a row is");
  assert.equal(planSheet(table, { ...s, noVilla: "company:other" }, villas, ["p1"]).lines.length, 3, "a complex of another company is refused");
});

test("dates that can be read both ways are asked about", () => {
  assert.equal(datesUnclear([["Date", "Amount"], ["03/04/2026", "1"]], 0), true);
  assert.equal(datesUnclear([["Date", "Amount"], ["23/04/2026", "1"]], 0), false);
});

test("blank rows of a file stay when asked, so row numbers match", async () => {
  const bytes = new TextEncoder().encode("Date;Amount\n\n1/2/2026;5\n\n").buffer as ArrayBuffer;
  const kept = await readTable("a.csv", bytes, true);
  assert.ok(kept.ok && kept.table.length === 3);
  const dropped = await readTable("a.csv", bytes);
  assert.ok(dropped.ok && dropped.table.length === 2);
});

test("who pays survives being stored", () => {
  for (const b of BEARER_KEYS) assert.equal(bearerOf(bearerColumns(b).costBearer, bearerColumns(b).ownerChargeable, b === "pool"), b);
});

test("expenses are compared with the three months before, one currency at a time", () => {
  const row = (date: string, type: string, amount: bigint, currency = "IDR"): ExpenseRow => ({ id: date + type, date, type, description: "", amountMinor: amount, currency, villaId: null, villaCode: "V-01", projectName: null, poolName: null, bearer: "owner", fromSheet: false, fromPayroll: false });
  const a = analyseExpenses([row("2026-09-02", "water", 100n), row("2026-10-02", "water", 100n), row("2026-11-02", "water", 150n), row("2026-11-03", "pool", 50n), row("2026-11-03", "pool", 9999n, "USD")], "2026-11", "IDR");
  assert.equal(a.totalMinor, 200n);
  assert.equal(a.usualMinor, 100n);
  assert.deepEqual(a.changes, [{ type: "water", nowMinor: 150n, usualMinor: 100n }]);
  assert.deepEqual(a.months.map((m) => m.amountMinor), [0n, 0n, 0n, 100n, 100n, 200n]);
});

test("an owner's scheme says what is still unknown, and names questions instead of rates", () => {
  assert.equal(missingTerms(NO_TERMS).length, 4);
  const t = { ...NO_TERMS, origin: "foreign" as const, taxResident: false, holding: "personal" as const, hasNpwp: false, taxPaidBy: "company" as const };
  assert.deepEqual(missingTerms(t), []);
  assert.deepEqual(missingTerms({ ...t, hasNpwp: true }), ["NPWP number"]);
  assert.ok(adviserQuestions(t).some((q) => q.includes("Article 26")));
  assert.ok(!adviserQuestions({ ...t, holding: "foreign_owned_company" }).some((q) => q.includes("Article 26")));
  assert.ok(adviserQuestions(t).every((q) => !/\d\s?%/.test(q)));
  assert.equal(readNpwp("01.234.567.8-901.000"), "012345678901000");
  assert.equal(readNpwp("12345"), null);
});

const rule: TaxRule = { id: "r", name: "PPh", percent: 2.5, base: "net", paidBy: "company", fromMonth: "2026-10-01", toMonth: "2026-11-01", dueDay: 31 };
test("a tax applies in its months, on its own base, never on a loss", () => {
  assert.deepEqual(["2026-09", "2026-10", "2026-11", "2026-12"].map((m) => rulesOf([rule], m).length), [0, 1, 1, 0]);
  assert.equal(taxOf(rule, 10000n, 4000n), 100n);
  assert.equal(taxOf({ ...rule, base: "gross" }, 10000n, 4000n), 250n);
  assert.equal(taxOf(rule, 10000n, -4000n) <= 0n, true);
  assert.equal(dueDate("2027-01", 31), "2027-02-28");
  assert.equal(dueDate("2026-12", 15), "2027-01-15");
});

const due = (paid: bigint[], dueOn: string | null = "2026-12-15"): TaxDue => ({ id: "d", name: "PBJT", month: "2026-11", ownerId: null, ownerName: null, villaCode: null, amountMinor: 1000n, currency: "IDR", dueOn, paidBy: "company", fromStatement: false, note: null, payments: paid.map((amountMinor, i) => ({ id: String(i), amountMinor, paidOn: "2026-12-01", reference: null })) });
test("a tax shows what is left and whether it is late", () => {
  assert.equal(leftOf(due([300n, 200n])), 500n);
  assert.equal(leftOf(due([1200n])), 0n);
  assert.equal(dueState(due([]), "2026-12-16"), "late");
  assert.equal(dueState(due([]), "2026-12-15"), "soon");
  assert.equal(dueState(due([]), "2026-12-01"), "open");
  assert.equal(dueState(due([], null), "2026-12-01"), "open");
  assert.equal(dueState(due([1000n]), "2026-12-30"), "paid");
});

const st = (over: Partial<SplitStatement>): SplitStatement => ({ villaId: "v1", villaCode: "V-01", ownerId: "o", ownerName: "O", currency: "IDR", status: "sent", incomeMinor: 100n, platformMinor: 10n, costsMinor: 15n, taxMinor: 5n, reserveMinor: 0n, oursMinor: 20n, ownerMinor: 50n, paidMinor: 0n, ...over });
test("shares add up per villa and owner, and currencies stay apart", () => {
  const rows = splitRows([st({}), st({ status: "draft" }), st({ currency: "USD" }), st({ villaId: "v2", villaCode: "V-02" })]);
  assert.equal(rows.length, 3);
  assert.deepEqual([rows[0]!.ownerMinor, rows[0]!.statements, rows[0]!.drafts], [100n, 2, 1]);
  const [idr, usd] = splitTotals(rows);
  assert.deepEqual([idr!.currency, idr!.incomeMinor, usd!.currency, usd!.incomeMinor], ["IDR", 300n, "USD", 100n]);
  assert.equal(rows[0]!.incomeMinor, 200n, "adding totals does not touch the rows");
});

test("report periods", () => {
  assert.deepEqual([readPeriod("2026-q4", "2026-01").from, readPeriod("2026-q4", "2026-01").to], ["2026-10-01", "2027-01-01"]);
  assert.equal(readPeriod("2026", "2026-01").to, "2027-01-01");
  assert.equal(readPeriod("nonsense", "2026-05").key, "2026-05");
  assert.equal(movePeriod(periodAt("quarter", "2026-02"), -1).key, "2025-q4");
});

test("report files keep numbers as numbers and text as text", async () => {
  const report = { columns: ["What", "Amount"], rows: [["=SUM(A1)", -12345n]] as [string, bigint][] };
  assert.match(reportCsv(report), /^\uFEFFWhat,Amount\r\n'=SUM\(A1\),-123\.45$/);
  const book = XLSX.read(await reportWorkbook([{ name: "Costs", ...report }]));
  const sheet = book.Sheets.Costs!;
  assert.deepEqual([sheet.A2!.t, sheet.A2!.v, sheet.A2!.f, sheet.B2!.t, sheet.B2!.v], ["s", "=SUM(A1)", undefined, "n", -123.45]);
});
