/**
 * Mgmt dashboard KPIs normalise IDR bookings to USD before summing — a
 * Rp 4.8M booking was summed as US$4.8M (prod ADR showed IDR 201.9M/night;
 * correct ≈ US$657).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync("src/features/dashboard/dashboard-cabinet-queries.ts", "utf8");

test("no raw SUM over bookings.gross_amount", () => {
  assert.doesNotMatch(src, /SUM\(\s*(b\.)?gross_amount\s*\)/);
});

test("IDR rows are converted with the same FX as the KPI formatter", () => {
  assert.match(src, /CASE WHEN b\.currency = 'IDR' THEN b\.gross_amount \/ \$\{FX_USD_TO_IDR\}/);
  assert.ok((src.match(/SUM\(\$\{GROSS_USD_B\}\)/g) ?? []).length >= 7);
});
