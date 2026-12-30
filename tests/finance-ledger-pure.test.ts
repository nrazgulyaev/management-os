import test from "node:test";
import assert from "node:assert/strict";
import { currenciesOf, ledgerMonth, reservePlaces, type LedgerRow, type ReserveMove } from "../src/features/finance/ledger-pure";
import { monthEnd } from "../src/features/finance/month-pure";

const row = (date: string, amountMinor: bigint, currency = "IDR", kind = "a", place = "V-01"): LedgerRow => ({ id: date + amountMinor, date, kind, villaId: null, place, description: "", amountMinor, currency });

test("a month keeps currencies apart and stands beside the month before", () => {
  const rows = [row("2026-12-01", 500n), row("2026-12-31", 300n, "IDR", "b", "V-02"), row("2026-11-30", 200n), row("2026-12-05", 9n, "USD")];
  const m = ledgerMonth(rows, "2026-12", "IDR");
  assert.equal(m.totalMinor, 800n);
  assert.equal(m.beforeMinor, 200n);
  assert.deepEqual(m.byKind.map((k) => [k.key, k.amountMinor]), [["a", 500n], ["b", 300n]]);
  assert.equal(m.months.length, 6);
  assert.equal(m.months.at(-2)?.amountMinor, 200n);
  assert.deepEqual(currenciesOf(rows), ["IDR", "USD"]);
});

test("money taken out lowers the reserve of its place", () => {
  const move = (m: ReserveMove["move"], amountMinor: bigint, date: string): ReserveMove => ({ place: "V-01", villaId: null, kind: "ffe", move: m, amountMinor, currency: "IDR", date });
  const [p] = reservePlaces([move("contribution", 1000n, "2026-01-01"), move("release", 300n, "2026-03-01"), move("adjustment", -50n, "2026-02-01")]);
  assert.equal(p?.totalMinor, 650n);
  assert.equal(p?.last, "2026-03-01");
  assert.equal(p?.kinds[0]?.amountMinor, 650n);
});

test("the last day of a month", () => {
  assert.equal(monthEnd("2028-02"), "2028-02-29");
  assert.equal(monthEnd("2026-12"), "2026-12-31");
});
