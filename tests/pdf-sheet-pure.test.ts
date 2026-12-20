import { test } from "node:test";
import assert from "node:assert/strict";
import { clampPage, markupsOnPage, planPdfRender } from "../src/lib/development/drawings/markup-pure";

test("markupsOnPage keeps only that page", () => {
  const items = [{ id: "a", page: 1 }, { id: "b", page: 2 }, { id: "c", page: 2 }];
  assert.deepEqual(markupsOnPage(items, 2).map((m) => m.id), ["b", "c"]);
  assert.deepEqual(markupsOnPage(items, 3), []);
});

test("clampPage bounds and sanitises", () => {
  assert.equal(clampPage(0, 5), 1);
  assert.equal(clampPage(9, 5), 5);
  assert.equal(clampPage(2.7, 5), 2);
  assert.equal(clampPage(NaN, 5), 1);
  assert.equal(clampPage(3, 0), 1);
});

test("planPdfRender scales with zoom and dpr", () => {
  const a = planPdfRender({ pageWidthPt: 612, pageHeightPt: 792, cssWidth: 800, viewScale: 1, dpr: 2 });
  assert.equal(a.canvasW, 1600);
  assert.equal(a.capped, false);
  const b = planPdfRender({ pageWidthPt: 612, pageHeightPt: 792, cssWidth: 800, viewScale: 2, dpr: 2 });
  assert.equal(b.canvasW, 3200);
  assert.ok(Math.abs(b.canvasH / b.canvasW - 792 / 612) < 0.01);
});

test("planPdfRender never renders below fit and caps pixels", () => {
  const low = planPdfRender({ pageWidthPt: 612, pageHeightPt: 792, cssWidth: 800, viewScale: 0.25, dpr: 1 });
  assert.equal(low.canvasW, 800);
  const huge = planPdfRender({ pageWidthPt: 2384, pageHeightPt: 3370, cssWidth: 1200, viewScale: 16, dpr: 3 });
  assert.equal(huge.capped, true);
  assert.ok(huge.canvasW * huge.canvasH <= 16_000_000 * 1.001);
  assert.ok(Math.max(huge.canvasW, huge.canvasH) <= 8192);
});

test("planPdfRender caps landscape longest side", () => {
  const p = planPdfRender({ pageWidthPt: 3370, pageHeightPt: 2384, cssWidth: 2000, viewScale: 8, dpr: 3, maxPixels: 1e9 });
  assert.equal(p.canvasW, 8192);
  assert.equal(p.capped, true);
});
