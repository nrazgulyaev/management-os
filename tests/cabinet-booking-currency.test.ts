import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PgDialect } from "drizzle-orm/pg-core";
import { bookingGrossUsdSql, BOOKING_FX_USD_TO_IDR } from "../src/lib/money/booking-gross-usd";

const dialect = new PgDialect();
const render = (alias: string | null) => dialect.sqlToQuery(bookingGrossUsdSql(alias)).sql;

test("bookingGrossUsdSql divides IDR rows by the FX rate", () => {
  assert.equal(
    render("b"),
    `(CASE WHEN b.currency = 'IDR' THEN b.gross_amount / ${BOOKING_FX_USD_TO_IDR} ELSE b.gross_amount END)`,
  );
  assert.equal(
    render(null),
    `(CASE WHEN currency = 'IDR' THEN gross_amount / ${BOOKING_FX_USD_TO_IDR} ELSE gross_amount END)`,
  );
  assert.throws(() => bookingGrossUsdSql("b; drop table x"));
});

// dashboard-cabinet-queries.ts is covered by tests/dashboard-booking-currency.test.ts (PR #359).
const FILES = [
  "src/features/bookings/bookings-cabinet-queries.ts",
  "src/features/finance/finance-cabinet-queries.ts",
  "src/features/owner-portal/owner-portal-queries.ts",
];

test("cabinet read-models never SUM / ORDER BY raw gross_amount", () => {
  for (const f of FILES) {
    const src = readFileSync(f, "utf8");
    assert.doesNotMatch(src, /SUM\(\s*(b\.)?gross_amount\s*\)/, `${f}: raw SUM(gross_amount)`);
    assert.doesNotMatch(src, /ORDER BY\s+(SUM\()?(b\.)?gross_amount/, `${f}: raw ORDER BY gross_amount`);
    assert.doesNotMatch(src, /currency\s*=\s*'USD'\s*THEN\s*gross_amount/, `${f}: IDR bookings dropped`);
  }
});
