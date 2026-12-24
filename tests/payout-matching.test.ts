import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as XLSX from "xlsx";
import {
  decimalText,
  detectDateOrder,
  differencesCsv,
  guessColumns,
  judgeBooking,
  lineKeys,
  money,
  numericToMinor,
  parseAmount,
  parseDay,
  readReport,
  sameSideOfSale,
  suggestBooking,
  type Mapping,
} from "../src/features/payout-matching/pure";
import { readTable } from "../src/features/payout-matching/read-table";

test("amounts: separators, signs, symbols", () => {
  const cases: Array<[string, bigint | null]> = [
    ["1,234.56", 123456n], ["1.234,56", 123456n], ["1.500.000", 150000000n], ["1,500", 150000n], ["1.500", 150000n],
    ["1500.5", 150050n], ["12,50", 1250n], ["0.500", 50n], ["Rp 8.500.000,00", 850000000n], ["IDR850000", 85000000n],
    ["-35,25", -3525n], ["(200000)", -20000000n], ["200.00-", -20000n], ["\u22125", -500n], ["-$1,200.00", -120000n],
    ["+7", 700n], ["12 345,67", 1234567n], ["250.00 USD", 25000n], ["1'000", 100000n],
    ["", null], ["abc", null], ["1,23,456", null], ["1.234.56", null], ["12.3456", null], ["1.", null], ["=1+1", null],
  ];
  for (const [text, want] of cases) assert.equal(parseAmount(text), want, text);
});

test("dates: formats and the day/month question", () => {
  assert.equal(parseDay("2027-03-09", null), "2027-03-09");
  assert.equal(parseDay("2027/3/9 14:00", null), "2027-03-09");
  assert.equal(parseDay("15/03/2027", null), "2027-03-15");
  assert.equal(parseDay("03/15/2027", null), "2027-03-15");
  assert.equal(parseDay("03/04/2027", null), null);
  assert.equal(parseDay("03/04/2027", "dmy"), "2027-04-03");
  assert.equal(parseDay("03/04/2027", "mdy"), "2027-03-04");
  assert.equal(parseDay("9.3.27", "dmy"), "2027-03-09");
  assert.equal(parseDay("9 Mar 2027", null), "2027-03-09");
  assert.equal(parseDay("March 9, 2027", null), "2027-03-09");
  assert.equal(parseDay("31/02/2027", "dmy"), null);
  assert.equal(detectDateOrder(["01/03/2027", "15/03/2027"]), "dmy");
  assert.equal(detectDateOrder(["03/04/2027"]), "ambiguous");
  assert.equal(detectDateOrder(["2027-03-04"]), null);
});

test("money text is exact and shows cents only when there are some", () => {
  assert.equal(money(850000000n, "IDR"), "IDR 8,500,000");
  assert.equal(money(-12500011n, "IDR"), "-IDR 125,000.11");
  assert.equal(money(120000n, "USD"), "USD 1,200.00");
  assert.equal(decimalText(-5n), "-0.05");
  assert.equal(numericToMinor("8500000.00"), 850000000n);
  assert.equal(numericToMinor("-1.5"), -150n);
  assert.throws(() => numericToMinor("1e5"));
});

const mapping: Mapping = {
  columns: { payoutRef: "Payout ID", paidOn: "Payout date", type: "Type", code: "Confirmation code", checkIn: "Start date", checkOut: "End date", listing: "Listing", currency: "Currency", amount: "Amount", commission: "Commission" },
  currency: "IDR",
  dateOrder: null,
  skipTypes: ["Payout"],
};
const fixture = (name: string) => readFileSync(`scripts/integration/_fixtures/${name}`);
const bytes = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

test("an invented CSV with a title line, two payouts and minus lines", async () => {
  const t = await readTable("a.csv", bytes(fixture("payout-invented-idr.csv")));
  assert.ok(t.ok);
  const r = readReport(t.table, mapping);
  assert.ok(r.ok);
  assert.equal(r.lines.length, 12);
  assert.equal(r.skippedType, 1);
  assert.deepEqual([...new Set(r.lines.map((l) => l.payoutRef))], ["P-1{T}", "P-2{T}"]);
  assert.equal(r.lines.at(-1)!.amountMinor, -20000000n);
  assert.equal(guessColumns(t.table[1]).code, "Confirmation code");
});

test("one unreadable row refuses the file; missing choices are asked for", () => {
  const head = ["Payout date", "Confirmation code", "Amount"];
  const base: Mapping = { columns: { paidOn: "Payout date", code: "Confirmation code", amount: "Amount" }, currency: "IDR", dateOrder: null, skipTypes: [] };
  const bad = readReport([head, ["2027-01-01", "A", "1"], ["2027-01-01", "B", "soon"]], base);
  assert.ok(!bad.ok && /row 3: amount "soon"/.test(bad.error));
  const amb = readReport([head, ["03/04/2027", "A", "1"]], base);
  assert.ok(!amb.ok && /two ways/.test(amb.error));
  assert.ok(!readReport([head, ["2027-01-01", "A", "1"]], { ...base, columns: { code: "Confirmation code", amount: "Amount" } }).ok);
  assert.ok(!readReport([head, ["2027-01-01", "A", "1"]], { ...base, columns: { ...base.columns, gross: "Gone" } }).ok);
});

test("XLSX: date cells and number cells", async () => {
  const sheet = XLSX.utils.aoa_to_sheet([["Payout date", "Confirmation code", "Amount"], [new Date(Date.UTC(2027, 2, 15)), 4012345678, 1234.5]], { cellDates: true });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "S");
  const out = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const t = await readTable("a.xlsx", bytes(out));
  assert.ok(t.ok);
  assert.deepEqual(t.table[1], ["2027-03-15", "4012345678", "1234.50"]);
});

test("file limits", async () => {
  assert.ok(!(await readTable("a.csv", new ArrayBuffer(5 * 1024 * 1024))).ok);
  const long = new TextEncoder().encode("a,b\n" + "1,2\n".repeat(5100));
  assert.ok(!(await readTable("a.csv", long.buffer as ArrayBuffer)).ok);
});

test("line keys: equal lines in one file differ, the same line elsewhere does not", () => {
  const line = { payoutKey: "ref:1", code: "A", currency: "IDR", amountMinor: 5n } as never;
  const [a, b] = lineKeys([line, line]);
  assert.notEqual(a, b);
  assert.equal(lineKeys([line])[0], a);
});

const booking = { status: "confirmed", currency: "IDR", grossMinor: 1000n, channelFeeMinor: 150n };
const l = (id: string, amountMinor: bigint, extra: Partial<{ commissionMinor: bigint; currency: string }> = {}) => ({ id, amountMinor, commissionMinor: null, currency: "IDR", ...extra });
const why = (lines: ReturnType<typeof l>[], b = booking, tol = 0n) => [...judgeBooking(lines, b, () => tol).values()].map((v) => v.reasons.join("+"));

test("judging a booking's lines", () => {
  assert.deepEqual(why([l("a", 850n)]), [""]);
  assert.deepEqual(why([l("a", 849n)]), ["amount_differs"]);
  assert.deepEqual(why([l("a", 849n)], booking, 1n), [""]);
  assert.deepEqual(why([l("a", 850n, { commissionMinor: -200n })]), ["commission_differs"]);
  assert.deepEqual(why([l("a", 400n), l("b", 450n)]), ["", ""]);
  assert.deepEqual(why([l("a", 400n), l("b", 400n)]), ["amount_differs", "amount_differs"]);
  assert.deepEqual(why([l("a", 850n), l("b", 850n)]), ["", "paid_twice"]);
  assert.deepEqual(why([l("a", 850n), l("b", -100n)]), ["money_taken_back", ""]);
  assert.deepEqual(why([l("a", 850n, { currency: "USD" })]), ["currency_differs"]);
  assert.deepEqual(why([l("a", 850n)], { ...booking, status: "cancelled" }), ["cancelled_but_paid"]);
});

test("a booking of another platform is never matched", () => {
  assert.equal(sameSideOfSale("booking_com", "booking"), true);
  assert.equal(sameSideOfSale("booking_com", "airbnb"), false);
  assert.equal(sameSideOfSale("airbnb", "direct"), true);
  assert.equal(sameSideOfSale("other", "airbnb"), true);
});

test("a suggestion needs one candidate that also agrees on amount or villa", () => {
  const line = { checkOut: "2027-03-18", amountMinor: 1700n, currency: "IDR", listing: "Lovely Sea Villa, Canggu" };
  const c = (id: string, expectedMinor: bigint, name: string) => ({ id, checkOut: "2027-03-18", currency: "IDR", expectedMinor, villaWords: [name] });
  assert.equal(suggestBooking(line, [c("a", 1700n, "Palm House"), c("b", 9n, "Rice House")], 0n), "a");
  assert.equal(suggestBooking(line, [c("a", 9n, "Sea Villa")], 0n), "a");
  assert.equal(suggestBooking(line, [c("a", 1700n, "Palm"), c("b", 1700n, "Rice")], 0n), null);
  assert.equal(suggestBooking(line, [c("a", 9n, "Palm")], 0n), null);
});

test("the export keeps spreadsheet formulas as text", () => {
  const csv = differencesCsv([
    { platform: "airbnb", payout: "=HYPERLINK(1)", paidOn: null, code: "+1", bookingCode: "@x", reasons: ["paid_twice"], currency: "IDR", amountMinor: -500n, expectedMinor: null, differenceMinor: null, state: "open", note: "a\n-b \"c\"" },
  ]);
  assert.match(csv, /"'=HYPERLINK\(1\)",,"'\+1","'@x","Paid twice","IDR",-5\.00,,,"open","a -b ""c"""/);
});
