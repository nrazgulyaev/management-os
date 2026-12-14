import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateBoqActual } from "../src/features/boq/actual-input";
import { computeVariance } from "../src/features/boq/variance";

const TODAY = "2026-12-14";

test("validateBoqActual: accepts qty + rate, rounds to column precision", () => {
  const r = validateBoqActual({ qty: "12.34567", rate: "1,250.555", recordedOn: "", note: "  " }, TODAY);
  assert.ok(r.ok);
  assert.deepEqual(r.value, { qty: 12.346, rate: 1250.56, recordedOn: null, note: null });
});

test("validateBoqActual: rejects zero / negative / empty qty", () => {
  for (const qty of ["0", "-1", "", "abc"]) {
    const r = validateBoqActual({ qty, rate: 10 }, TODAY);
    assert.equal(r.ok, false, `qty=${qty}`);
  }
});

test("validateBoqActual: rate may be 0 (free-issue material) but not negative", () => {
  assert.ok(validateBoqActual({ qty: 1, rate: 0 }, TODAY).ok);
  assert.equal(validateBoqActual({ qty: 1, rate: -5 }, TODAY).ok, false);
});

test("validateBoqActual: date must be valid and not in the future", () => {
  assert.ok(validateBoqActual({ qty: 1, rate: 1, recordedOn: TODAY }, TODAY).ok);
  assert.equal(validateBoqActual({ qty: 1, rate: 1, recordedOn: "2026-12-15" }, TODAY).ok, false);
  assert.equal(validateBoqActual({ qty: 1, rate: 1, recordedOn: "14/12/2026" }, TODAY).ok, false);
});

test("validateBoqActual: note capped at 500 chars", () => {
  assert.equal(validateBoqActual({ qty: 1, rate: 1, note: "x".repeat(501) }, TODAY).ok, false);
});

test("recorded actuals feed the existing variance math", () => {
  // Plan 100 m3 @ 50; two deliveries 60 @ 52 and 50 @ 55 → 5,870 vs 5,000.
  const qty = 60 + 50;
  const cost = 60 * 52 + 50 * 55;
  const v = computeVariance({ qty: 100, rate: 50 }, { qty, rate: cost / qty });
  assert.equal(Math.round(v.actual), 5870);
  assert.equal(v.tone, "danger");
  assert.ok(v.flagged);
});

test("actions: org-scoped, PO must match org + project, audited", () => {
  const src = readFileSync("src/lib/development/server/boq/boq-actual-actions.ts", "utf8");
  assert.match(src, /^"use server";/);
  assert.match(src, /eq\(boqItems\.organizationId, organizationId\)/);
  assert.match(src, /eq\(purchaseOrders\.organizationId, organizationId\)/);
  assert.match(src, /eq\(purchaseOrders\.projectId, line\.projectId\)/);
  assert.match(src, /eq\(boqActuals\.organizationId, organizationId\)/);
  assert.match(src, /boq_actual\.record/);
  assert.match(src, /boq_actual\.delete/);
  // Only the two actions are exported as RPCs.
  const exported = [...src.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(exported.sort(), ["deleteBoqActualAction", "recordBoqActualAction"]);
});
