import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildXeroCsv, buildJurnalCsv, findUnmapped, minorToDecimal2, ddmmyyyy, UnbalancedJournalError,
  type ExportEntry, type ExportMap,
} from "../src/lib/development/accounting-export/gl-export-pure";
import { buildCostReport, type CostReportCategoryInput } from "../src/lib/development/construction-money/cost-control-pure";

const entry = (id: string, memo: string, lines: [string, bigint, bigint][]): ExportEntry => ({
  id, entryDate: "2026-03-05", memo, currency: "USD",
  lines: lines.map(([c, d, cr]) => ({ accountCode: c, accountName: `N${c}`, debitMinor: d, creditMinor: cr, lineMemo: null })),
});
const map: ExportMap = { "1000": { code: "090" }, "2000": { code: "800", name: "Trade creditors" } };
const e1 = entry("aaaaaaaa-1111-2222-3333-444444444444", 'Bill "X", Ltd', [["1000", 0n, 12345n], ["2000", 12345n, 0n]]);

test("decimals + dates", () => {
  assert.equal(minorToDecimal2(5n), "0.05");
  assert.equal(minorToDecimal2(-123456n), "-1234.56");
  assert.equal(ddmmyyyy("2026-03-05"), "05/03/2026");
});

test("xero csv: signed amounts, each journal sums to zero, quoting", () => {
  const csv = buildXeroCsv([e1], map);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 3);
  assert.ok(lines[0].startsWith("*Narration,*Date"));
  assert.ok(lines[1].startsWith('"JE-AAAAAAAA Bill ""X"", Ltd",05/03/2026'));
  const amounts = lines.slice(1).map((l) => l.match(/Tax Exempt,(-?[\d.]+)/)![1]);
  assert.deepEqual(amounts, ["-123.45", "123.45"]);
});

test("jurnal csv: debit total equals credit total", () => {
  const rows = buildJurnalCsv([e1], map).trim().split("\r\n").slice(1).map((l) => l.split(","));
  const dr = rows.reduce((s, r) => s + Number(r[r.length - 4]), 0);
  assert.equal(dr.toFixed(2), "123.45");
  assert.ok(buildJurnalCsv([e1], map).includes("Trade creditors"));
});

test("unbalanced journal refuses to export", () => {
  const bad = entry("bbbbbbbb-1", "bad", [["1000", 100n, 0n], ["2000", 0n, 99n]]);
  assert.throws(() => buildXeroCsv([bad], map), UnbalancedJournalError);
  assert.throws(() => buildJurnalCsv([bad], map), UnbalancedJournalError);
});

test("unmapped accounts are listed (blank code counts as unmapped)", () => {
  const e = entry("cccccccc-1", "m", [["1000", 5n, 0n], ["5000", 0n, 5n], ["4000", 0n, 0n]]);
  assert.deepEqual(findUnmapped([e], { ...map, "4000": { code: "  " } }).map((a) => a.code), ["4000", "5000"]);
});

test("formula injection in memo is neutralised", () => {
  const e = entry("dddddddd-1", "=HYPERLINK(1)", [["1000", 1n, 0n], ["2000", 0n, 1n]]);
  assert.ok(buildXeroCsv([e], map).includes("'=HYPERLINK(1)"));
});

const cat = (o: Partial<CostReportCategoryInput> & { categoryId: string }): CostReportCategoryInput => ({
  categoryCode: o.categoryId, categoryName: o.categoryId, originalBudgetUsd: 0n, approvedCoUsd: 0n, committedUsd: 0n,
  incurredUsd: 0n, unlinkedIncurredUsd: 0n, unclaimedOnCommitmentsUsd: 0n, paidUsd: 0n, retentionHeldUsd: 0n,
  pendingCoExposureUsd: 0n, overrideCostToCompleteUsd: null, overrideNote: null, ...o,
});

test("cost report: totals equal sum of lines; AFC = actual + ETC; % complete", () => {
  const { rows, totals } = buildCostReport([
    cat({ categoryId: "A", originalBudgetUsd: 100_00n, approvedCoUsd: 20_00n, incurredUsd: 30_00n, unlinkedIncurredUsd: 30_00n }),
    cat({ categoryId: "B", originalBudgetUsd: 50_00n, committedUsd: 60_00n, incurredUsd: 10_00n, unclaimedOnCommitmentsUsd: 50_00n }),
    cat({ categoryId: "C", originalBudgetUsd: 10_00n, incurredUsd: 4_00n, unlinkedIncurredUsd: 4_00n, overrideCostToCompleteUsd: 9_00n }),
  ]);
  const sum = (k: "revisedBudgetUsd" | "incurredUsd" | "costToCompleteUsd" | "anticipatedFinalCostUsd" | "varianceUsd") =>
    rows.reduce((s, r) => s + r[k], 0n);
  assert.equal(totals.revisedBudgetUsd, sum("revisedBudgetUsd"));
  assert.equal(totals.incurredUsd, sum("incurredUsd"));
  assert.equal(totals.costToCompleteUsd, sum("costToCompleteUsd"));
  assert.equal(totals.anticipatedFinalCostUsd, sum("anticipatedFinalCostUsd"));
  assert.equal(totals.varianceUsd, sum("varianceUsd"));
  assert.equal(totals.anticipatedFinalCostUsd, totals.incurredUsd + totals.costToCompleteUsd);
  // A: revised 120, ETC = 120-30 = 90, AFC 120; B: revised 50 < committed 60 -> ETC = 50 (unclaimed), AFC 60
  assert.equal(rows[0].costToCompleteUsd, 90_00n);
  assert.equal(rows[1].costToCompleteUsd, 50_00n);
  assert.equal(rows[1].anticipatedFinalCostUsd, 60_00n);
  assert.equal(rows[2].costToCompleteUsd, 9_00n); // override wins
  assert.equal(rows[0].percentCompleteBps, 2500n);
  assert.equal(totals.percentCompleteBps, (totals.incurredUsd * 10000n + totals.anticipatedFinalCostUsd / 2n) / totals.anticipatedFinalCostUsd);
});
