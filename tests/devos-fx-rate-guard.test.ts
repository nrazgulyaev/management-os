import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { needsFxResolution, pinnedUnitsPerUsd } from "../src/lib/money/fx-pinned";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("placeholder rate 1 on a non-USD amount must be resolved", () => {
  assert.equal(needsFxResolution("IDR", "1"), true);
  assert.equal(needsFxResolution("IDR", "1.0"), true);
  assert.equal(needsFxResolution("IDR", "16300"), false);
  assert.equal(needsFxResolution("USD", "1"), false);
  assert.equal(needsFxResolution("USDT", 1), false);
  assert.equal(pinnedUnitsPerUsd("idr"), 15_800);
  assert.equal(pinnedUnitsPerUsd("XYZ"), null);
});

test("core never books a non-USD amount at rate 1; action resolves today's rate first", () => {
  const core = read("src/lib/development/server/transaction-core.ts");
  assert.match(core, /if \(needsFxResolution\(parsed\.currency, parsed\.fxRateAtTransaction\)\)/);
  const action = read("src/lib/development/server/transaction-actions.ts");
  const i = action.indexOf("needsFxResolution(input.currency");
  assert.ok(i > 0 && i < action.indexOf("db.transaction("), "resolved before the DB transaction");
  assert.match(action, /getFxRate\("USD", input\.currency\)/);
});

test("transaction form: empty rate = today's rate (no 1.0 default)", () => {
  const form = read("src/components/development/finance/transaction-modal-form.tsx");
  assert.doesNotMatch(form, /defaultValue="1\.0"/);
  assert.match(form, /placeholder="auto"/);
});
