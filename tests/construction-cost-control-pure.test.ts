import { test } from "node:test";
import assert from "node:assert/strict";
import {
  roundHalfUpDiv, parseMajorToMinor, minorToDecimal, percentToBps, parseRetentionPercent,
  computeRetentionMinor, computeClaim, claimCapError, summarizeRetention, allocateRelease,
  claimDisplayStatus, toUsdMinor, fromUsdMinor, applyCoImpact, buildCostReportRow, buildCostReport,
  costReportToCsv, MoneyInputError, type CostReportCategoryInput,
} from "../src/lib/development/construction-money/cost-control-pure";

const B = (n: number | string) => BigInt(n);

test("roundHalfUpDiv rounds half away from zero", () => {
  assert.equal(roundHalfUpDiv(B(5), B(2)), B(3));
  assert.equal(roundHalfUpDiv(B(4), B(3)), B(1));
  assert.equal(roundHalfUpDiv(B(-5), B(2)), B(-3));
  assert.equal(roundHalfUpDiv(B(7), B(3)), B(2));
  assert.equal(roundHalfUpDiv(B(0), B(3)), B(0));
  assert.throws(() => roundHalfUpDiv(B(1), B(0)));
});

test("parseMajorToMinor is exact and refuses extra precision / negatives", () => {
  assert.equal(parseMajorToMinor("12,500.50", "USD"), B(1250050));
  assert.equal(parseMajorToMinor("1", "IDR"), B(100));
  assert.equal(parseMajorToMinor("0.000001", "USDT"), B(1));
  assert.equal(parseMajorToMinor("-5.00", "USD", { allowNegative: true }), B(-500));
  assert.throws(() => parseMajorToMinor("1.005", "USD"), MoneyInputError);
  assert.throws(() => parseMajorToMinor("-1", "USD"), MoneyInputError);
  assert.throws(() => parseMajorToMinor("abc", "USD"), MoneyInputError);
});

test("minorToDecimal", () => {
  assert.equal(minorToDecimal(B(1250050)), "12500.50");
  assert.equal(minorToDecimal(B(5)), "0.05");
  assert.equal(minorToDecimal(B(-5)), "-0.05");
  assert.equal(minorToDecimal(B(1), "USDT"), "0.000001");
});

test("percent / retention bounds", () => {
  assert.equal(percentToBps("7.5"), B(750));
  assert.equal(percentToBps(10), B(1000));
  assert.throws(() => percentToBps("1.234"));
  assert.equal(parseRetentionPercent("50"), B(5000));
  assert.throws(() => parseRetentionPercent("50.01"));
});

test("retention is rounded half-up on the minor unit", () => {
  // 5% of 0.10 = 0.005 -> half-up to 0.01
  assert.equal(computeRetentionMinor(B(10), B(500)), B(1));
  // 5% of 0.09 = 0.0045 -> 0.00
  assert.equal(computeRetentionMinor(B(9), B(500)), B(0));
  assert.equal(computeRetentionMinor(B(1_000_000), B(1000)), B(100_000));
  assert.equal(computeRetentionMinor(B(1_000_000), B(0)), B(0));
});

test("computeClaim by amount: gross = retention + net, cumulative and % complete", () => {
  const c = computeClaim({ contractValueMinor: B(10_000_000), claimedBeforeMinor: B(2_000_000), mode: "amount", amountMinor: B(1_500_000), retentionBps: B(1000) });
  assert.equal(c.grossMinor, B(1_500_000));
  assert.equal(c.retentionMinor, B(150_000));
  assert.equal(c.netPayableMinor, B(1_350_000));
  assert.equal(c.cumulativeClaimedMinor, B(3_500_000));
  assert.equal(c.percentCompleteBps, B(3500));
  assert.equal(c.remainingMinor, B(6_500_000));
  assert.ok(c.withinCap);
  assert.equal(c.grossMinor, c.retentionMinor + c.netPayableMinor);
});

test("computeClaim by cumulative percent derives this period's amount", () => {
  const c = computeClaim({ contractValueMinor: B(10_000_000), claimedBeforeMinor: B(2_000_000), mode: "percent_to_date", percentToDate: "45", retentionBps: B(500) });
  assert.equal(c.grossMinor, B(2_500_000)); // 45% = 4.5M, minus 2M already claimed
  assert.equal(c.percentCompleteBps, B(4500));
  assert.throws(() => computeClaim({ contractValueMinor: B(10_000_000), claimedBeforeMinor: B(2_000_000), mode: "percent_to_date", percentToDate: "20", retentionBps: B(0) }), MoneyInputError);
});

test("cumulative cap: claims may reach but not exceed the contract value", () => {
  const exact = computeClaim({ contractValueMinor: B(1000), claimedBeforeMinor: B(600), mode: "amount", amountMinor: B(400), retentionBps: B(0) });
  assert.ok(exact.withinCap);
  assert.equal(claimCapError(exact, B(1000), "USD"), null);
  const over = computeClaim({ contractValueMinor: B(1000), claimedBeforeMinor: B(600), mode: "amount", amountMinor: B(401), retentionBps: B(0) });
  assert.ok(!over.withinCap);
  assert.equal(over.overByMinor, B(1));
  assert.match(claimCapError(over, B(1000), "USD") ?? "", /change order/);
  assert.throws(() => computeClaim({ contractValueMinor: B(1000), claimedBeforeMinor: B(0), mode: "amount", amountMinor: B(0), retentionBps: B(0) }));
});

test("retention balance and oldest-first release allocation", () => {
  const s = summarizeRetention([{ retentionMinor: B(100), releasedMinor: B(30) }, { retentionMinor: B(50), releasedMinor: B(0) }]);
  assert.deepEqual(s, { withheldMinor: B(150), releasedMinor: B(30), balanceMinor: B(120) });
  const a = allocateRelease(B(90), [{ id: "c1", heldMinor: B(70) }, { id: "c2", heldMinor: B(50) }]);
  assert.deepEqual(a, [{ id: "c1", amountMinor: B(70) }, { id: "c2", amountMinor: B(20) }]);
  assert.equal(a.reduce((x, y) => x + y.amountMinor, B(0)), B(90));
  assert.throws(() => allocateRelease(B(121), [{ id: "c1", heldMinor: B(70) }, { id: "c2", heldMinor: B(50) }]), MoneyInputError);
  assert.throws(() => allocateRelease(B(0), [{ id: "c1", heldMinor: B(70) }]));
  assert.deepEqual(allocateRelease(B(5), [{ id: "z", heldMinor: B(0) }, { id: "c2", heldMinor: B(50) }]), [{ id: "c2", amountMinor: B(5) }]);
});

test("claim display status", () => {
  const base = { status: "approved", totalMinor: B(1000), retentionMinor: B(100), retentionReleasedMinor: B(0) };
  assert.equal(claimDisplayStatus({ ...base, paidMinor: B(0) }), "approved");
  assert.equal(claimDisplayStatus({ ...base, paidMinor: B(500) }), "part_paid");
  assert.equal(claimDisplayStatus({ ...base, paidMinor: B(900) }), "paid_retention_held");
  assert.equal(claimDisplayStatus({ ...base, retentionReleasedMinor: B(100), paidMinor: B(900) }), "part_paid");
  assert.equal(claimDisplayStatus({ ...base, retentionReleasedMinor: B(100), paidMinor: B(1000) }), "paid");
  assert.equal(claimDisplayStatus({ ...base, status: "draft", paidMinor: null, totalMinor: null }), "draft");
});

test("FX conversion is half-up and round-trips within a minor unit", () => {
  assert.equal(toUsdMinor(B(100), "USD", "1"), B(100));
  // 1,600,000 IDR (minor 160,000,000) at 16,000 -> 100 USD (minor 10,000)
  assert.equal(toUsdMinor(B(160_000_000), "IDR", "16000"), B(10_000));
  // 1 IDR minor-cent at 16000: 100 minor = 1 IDR => 1/16000 USD = 0.0000625 USD -> 0 minor
  assert.equal(toUsdMinor(B(100), "IDR", "16000"), B(0));
  // half-up: 80 IDR / 16000 = 0.005 USD = exactly half a cent -> 1 minor; just below -> 0
  assert.equal(toUsdMinor(B(8_000), "IDR", "16000"), B(1));
  assert.equal(toUsdMinor(B(7_999), "IDR", "16000"), B(0));
  assert.equal(toUsdMinor(B(-160_000_000), "IDR", "16000"), B(-10_000));
  assert.equal(fromUsdMinor(B(10_000), "IDR", "16000"), B(160_000_000));
  assert.equal(toUsdMinor(B(2_500_000), "USDT", "1"), B(250)); // 2.5 USDT = 2.50 USD
  assert.throws(() => toUsdMinor(B(1), "IDR", "0"));
});

test("change order impact converts to USD and to the commitment currency", () => {
  const same = applyCoImpact({ impactMinor: B(320_000_000), impactCurrency: "IDR", impactUnitsPerUsd: "16000", commitment: { currency: "IDR", fxRateAtCommit: "15000" } });
  assert.equal(same.usdMinor, B(20_000));
  assert.equal(same.commitmentDeltaMinor, B(320_000_000)); // exact, not re-converted
  const cross = applyCoImpact({ impactMinor: B(10_000), impactCurrency: "USD", impactUnitsPerUsd: "1", commitment: { currency: "IDR", fxRateAtCommit: "15000" } });
  assert.equal(cross.commitmentDeltaMinor, B(150_000_000));
  const neg = applyCoImpact({ impactMinor: B(-10_000), impactCurrency: "USD", impactUnitsPerUsd: "1" });
  assert.equal(neg.usdMinor, B(-10_000));
  assert.equal(neg.commitmentDeltaMinor, null);
});

const cat = (o: Partial<CostReportCategoryInput> = {}): CostReportCategoryInput => ({
  categoryId: "c", categoryCode: "C1", categoryName: "Cat", originalBudgetUsd: B(0), approvedCoUsd: B(0),
  committedUsd: B(0), incurredUsd: B(0), unlinkedIncurredUsd: B(0), unclaimedOnCommitmentsUsd: B(0), paidUsd: B(0),
  retentionHeldUsd: B(0), pendingCoExposureUsd: B(0), overrideCostToCompleteUsd: null, overrideNote: null, ...o,
});

test("cost report: nothing committed -> cost to complete = revised budget, no variance", () => {
  const r = buildCostReportRow(cat({ originalBudgetUsd: B(100), approvedCoUsd: B(20) }));
  assert.equal(r.revisedBudgetUsd, B(120));
  assert.equal(r.costToCompleteUsd, B(120));
  assert.equal(r.anticipatedFinalCostUsd, B(120));
  assert.equal(r.varianceUsd, B(0));
  assert.ok(!r.isOverrun);
});

test("cost report: committed + claimed within budget", () => {
  // revised 100, committed 60, claimed 20 on it -> CTC = 40 + 40 = 80, AFC = 100
  const r = buildCostReportRow(cat({ originalBudgetUsd: B(100), committedUsd: B(60), incurredUsd: B(20), unclaimedOnCommitmentsUsd: B(40), paidUsd: B(10) }));
  assert.equal(r.costToCompleteUsd, B(80));
  assert.equal(r.anticipatedFinalCostUsd, B(100));
  assert.equal(r.varianceUsd, B(0));
});

test("cost report: commitment above budget is an overrun", () => {
  const r = buildCostReportRow(cat({ originalBudgetUsd: B(100), committedUsd: B(120), incurredUsd: B(20), unclaimedOnCommitmentsUsd: B(100) }));
  assert.equal(r.costToCompleteUsd, B(100));
  assert.equal(r.anticipatedFinalCostUsd, B(120));
  assert.equal(r.varianceUsd, B(20));
  assert.equal(r.variancePercentBps, B(2000));
  assert.ok(r.isOverrun);
});

test("cost report: a direct (unlinked) bill is not double counted", () => {
  const r = buildCostReportRow(cat({ originalBudgetUsd: B(100), incurredUsd: B(30), unlinkedIncurredUsd: B(30) }));
  assert.equal(r.costToCompleteUsd, B(70));
  assert.equal(r.anticipatedFinalCostUsd, B(100));
});

test("cost report: approved change order raises the revised budget and clears an overrun", () => {
  const before = buildCostReportRow(cat({ originalBudgetUsd: B(100), committedUsd: B(120), unclaimedOnCommitmentsUsd: B(120) }));
  const after = buildCostReportRow(cat({ originalBudgetUsd: B(100), approvedCoUsd: B(20), committedUsd: B(120), unclaimedOnCommitmentsUsd: B(120) }));
  assert.equal(before.varianceUsd, B(20));
  assert.equal(after.revisedBudgetUsd, B(120));
  assert.equal(after.varianceUsd, B(0));
});

test("cost report: manual override replaces cost to complete; unbudgeted flag", () => {
  const r = buildCostReportRow(cat({ originalBudgetUsd: B(100), incurredUsd: B(10), overrideCostToCompleteUsd: B(500), overrideNote: "re-tender" }));
  assert.equal(r.autoCostToCompleteUsd, B(100));
  assert.equal(r.costToCompleteUsd, B(500));
  assert.equal(r.anticipatedFinalCostUsd, B(510));
  assert.ok(r.isOverridden && r.isOverrun);
  const u = buildCostReportRow(cat({ incurredUsd: B(5), unlinkedIncurredUsd: B(5) }));
  assert.ok(u.isUnbudgeted);
  assert.equal(u.variancePercentBps, null);
});

test("cost report totals and CSV (escaping, exact decimals)", () => {
  const rep = buildCostReport([
    cat({ categoryId: "b", categoryCode: "B", categoryName: 'Roof, "tiles"', originalBudgetUsd: B(10_000), incurredUsd: B(2_500), unlinkedIncurredUsd: B(2_500) }),
    cat({ categoryId: "a", categoryCode: "A", categoryName: "Shell", originalBudgetUsd: B(5), pendingCoExposureUsd: B(7) }),
  ]);
  assert.equal(rep.rows[0].categoryCode, "A");
  assert.equal(rep.totals.originalBudgetUsd, B(10_005));
  assert.equal(rep.totals.pendingCoExposureUsd, B(7));
  const csv = costReportToCsv(rep);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 4);
  assert.match(lines[2], /"Roof, ""tiles"""/);
  assert.match(lines[2], /,100\.00,/);
  assert.match(lines[3], /^,TOTAL,100\.05,/);
});
