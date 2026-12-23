import { test } from "node:test";
import assert from "node:assert/strict";
import { missingFields, monthRange, monthReport, numericToMinor, percentScaled, periodOf, ruleApplies, stayTaxes, type ReportStay, type TaxRule } from "../src/features/stay-tax/stay-tax-pure";

// The figures below are arithmetic examples, not rates that apply anywhere.
const rule = (o: Partial<TaxRule> = {}): TaxRule => ({ id: "r1", name: "Levy", calc: "percent", percent: "10", amountMinor: null, currency: null, base: "accommodation", included: false, countChildren: true, validFrom: "2027-01-01", validTo: null, villaIds: null, ...o });
const stay = (o: Partial<ReportStay> = {}): ReportStay => ({ bookingCode: "B1", villaId: "v1", villaName: "V1", checkIn: "2027-03-01", checkOut: "2027-03-04", nights: 3, adults: 2, children: 1, currency: "IDR", priceMinor: 100_000_00n, cleaningMinor: 5_000_00n, ...o });

test("no rules calculate nothing", () => {
  assert.deepEqual(stayTaxes(stay(), []), { lines: [], problems: [] });
});

test("percent on top, with and without the cleaning fee", () => {
  assert.equal(stayTaxes(stay(), [rule()]).lines[0].taxMinor, 10_000_00n);
  assert.equal(stayTaxes(stay(), [rule({ base: "accommodation_fees" })]).lines[0].taxMinor, 10_500_00n);
});

test("included percents are taken out of the price together", () => {
  const { lines } = stayTaxes(stay({ priceMinor: 11_500n }), [rule({ included: true }), rule({ id: "r2", percent: "5", included: true })]);
  assert.deepEqual(lines.map((l) => l.taxMinor), [1_000n, 500n]);
});

test("halves round up, exactly, on large amounts", () => {
  assert.equal(stayTaxes(stay({ priceMinor: 5n }), [rule()]).lines[0].taxMinor, 1n);
  assert.equal(stayTaxes(stay({ priceMinor: 4n }), [rule()]).lines[0].taxMinor, 0n);
  assert.equal(stayTaxes(stay({ priceMinor: 900_000_000_000_000_05n }), [rule()]).lines[0].taxMinor, 90_000_000_000_000_01n);
});

test("fixed amounts per night, person and person-night", () => {
  const fixed = (calc: TaxRule["calc"], o: Partial<TaxRule> = {}) => stayTaxes(stay(), [rule({ calc, percent: null, amountMinor: 100n, currency: "IDR", ...o })]).lines[0].taxMinor;
  assert.equal(fixed("per_night"), 300n);
  assert.equal(fixed("per_person"), 300n);
  assert.equal(fixed("per_person", { countChildren: false }), 200n);
  assert.equal(fixed("per_person_night"), 900n);
});

test("what cannot be calculated is said, not guessed", () => {
  const fixed = rule({ calc: "per_person", percent: null, amountMinor: 100n, currency: "USD" });
  assert.match(stayTaxes(stay(), [fixed]).problems[0], /USD/);
  assert.match(stayTaxes(stay({ currency: "USD", adults: null }), [fixed]).problems[0], /number of guests/);
});

test("dates and villas limit a rule", () => {
  assert.equal(ruleApplies(rule({ validTo: "2027-02-28" }), stay()), false);
  assert.equal(ruleApplies(rule({ validFrom: "2027-03-02" }), stay()), false);
  assert.equal(ruleApplies(rule({ villaIds: ["v2"] }), stay()), false);
  assert.equal(ruleApplies(rule({ validFrom: "2027-03-01", validTo: "2027-03-01" }), stay()), true);
});

test("month report: per villa and currency, sum of rounded bookings, free stays left out", () => {
  const r = monthReport(
    [stay({ priceMinor: 5n, cleaningMinor: 0n }), stay({ bookingCode: "B2", priceMinor: 5n, cleaningMinor: 0n }), stay({ bookingCode: "B3", currency: "USD" }), stay({ bookingCode: "FREE", priceMinor: 0n })],
    [rule()],
  );
  assert.equal(r.villas.length, 2);
  const idr = r.villas.find((v) => v.currency === "IDR")!;
  assert.deepEqual([idr.stays, idr.priceMinor, idr.taxes[0].baseMinor, idr.taxes[0].taxMinor], [2, 10n, 10n, 2n]);
  assert.equal(r.totals.length, 2);
  assert.equal(r.problems[0].bookingCode, "FREE");
});

test("inputs", () => {
  assert.equal(percentScaled("7.5"), 7_500_000n);
  for (const bad of ["0", "101", "-1", "a", "1,5"]) assert.equal(percentScaled(bad), null);
  assert.equal(numericToMinor("1234.5"), 123450n);
  assert.deepEqual(monthRange("2027-12"), { from: "2027-12-01", to: "2028-01-01" });
  assert.equal(monthRange("2027-13"), null);
  assert.equal(periodOf("2027-02-30", "2027-03-01"), null);
  assert.equal(periodOf("2027-03-02", "2027-03-01"), null);
  assert.deepEqual(missingFields({ fullName: "A", nationality: " " }, ["fullName", "nationality", "idNumber"]), ["nationality", "idNumber"]);
});
