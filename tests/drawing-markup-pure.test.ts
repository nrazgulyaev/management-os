import { test } from "node:test";
import assert from "node:assert/strict";
import {
  screenToNorm, normToScreen, zoomAt, normalizeGeometry, anchorOf, colorForUser, AUTHOR_PALETTE,
  filterMarkups, ghostMarkups, buildRfiQuestion, projectCodeFromSlug, MAX_SCALE, MIN_SCALE,
} from "../src/lib/development/drawings/markup-pure";

const size = { w: 1000, h: 500 };
test("screen<->norm roundtrip survives zoom/pan", () => {
  for (const v of [{ scale: 1, tx: 0, ty: 0 }, { scale: 3.5, tx: -120, ty: 44 }, { scale: 0.5, tx: 10, ty: 10 }]) {
    const p = { x: 0.37, y: 0.81 };
    const s = normToScreen(p, v, size);
    const n = screenToNorm(s.x, s.y, v, size);
    assert.ok(Math.abs(n.x - p.x) < 1e-9 && Math.abs(n.y - p.y) < 1e-9);
  }
});
test("same norm point maps to different screen px at different zoom", () => {
  const a = normToScreen({ x: 0.5, y: 0.5 }, { scale: 1, tx: 0, ty: 0 }, size);
  const b = normToScreen({ x: 0.5, y: 0.5 }, { scale: 2, tx: 0, ty: 0 }, size);
  assert.equal(a.x, 500); assert.equal(b.x, 1000);
});
test("zoomAt keeps cursor point fixed and clamps", () => {
  const v = { scale: 1, tx: 0, ty: 0 };
  const before = screenToNorm(300, 200, v, size);
  const z = zoomAt(v, 2, 300, 200);
  const after = screenToNorm(300, 200, z, size);
  assert.ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9);
  assert.equal(zoomAt(v, 1000, 0, 0).scale, MAX_SCALE);
  assert.equal(zoomAt(v, 0.0001, 0, 0).scale, MIN_SCALE);
});
test("normalizeGeometry pins clamp and reject junk", () => {
  assert.deepEqual(normalizeGeometry("comment", { x: 1.4, y: -2 }), { type: "point", x: 1, y: 0 });
  assert.equal(normalizeGeometry("comment", { x: "a", y: 1 }), null);
  assert.equal(normalizeGeometry("nope", { x: 0, y: 0 }), null);
  assert.equal(normalizeGeometry("comment", null), null);
  assert.equal(normalizeGeometry("comment", { x: NaN, y: 0 }), null);
});
test("normalizeGeometry rect handles negative size + degenerate", () => {
  const g = normalizeGeometry("cloud", { x: 0.6, y: 0.6, w: -0.2, h: -0.1 }) as { type: string; x: number; y: number; w: number; h: number };
  assert.equal(g.type, "rect");
  assert.ok([[g.x, 0.4], [g.y, 0.5], [g.w, 0.2], [g.h, 0.1]].every(([a, b]) => Math.abs(a - b) < 1e-9));
  assert.equal(normalizeGeometry("rect", { x: 0.1, y: 0.1, w: 0, h: 0.3 }), null);
});
test("normalizeGeometry arrow + text", () => {
  assert.equal(normalizeGeometry("arrow", { x1: 0.1, y1: 0.1, x2: 0.1, y2: 0.1 }), null);
  assert.deepEqual(normalizeGeometry("arrow", { x1: 0, y1: 0, x2: 2, y2: 0.5 }), { type: "arrow", x1: 0, y1: 0, x2: 1, y2: 0.5 });
  assert.deepEqual(normalizeGeometry("text", { x: 0.2, y: 0.3 }), { type: "text", x: 0.2, y: 0.3 });
});
test("anchorOf", () => {
  const c = anchorOf({ type: "rect", x: 0.2, y: 0.2, w: 0.2, h: 0.4 });
  assert.ok(Math.abs(c.x - 0.3) < 1e-9 && Math.abs(c.y - 0.4) < 1e-9);
  assert.deepEqual(anchorOf({ type: "arrow", x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.9 }), { x: 0.1, y: 0.2 });
});
test("colorForUser deterministic + in palette", () => {
  assert.equal(colorForUser("abc"), colorForUser("abc"));
  assert.ok(AUTHOR_PALETTE.includes(colorForUser("some-user-id")));
  assert.equal(colorForUser(null), AUTHOR_PALETTE[0]);
});
test("filterMarkups", () => {
  const items = [
    { kind: "issue", status: "open", createdBy: "a" },
    { kind: "comment", status: "resolved", createdBy: "b" },
    { kind: "rect", status: "open", createdBy: "b" },
  ];
  assert.equal(filterMarkups(items, { status: "open" }).length, 2);
  assert.equal(filterMarkups(items, { author: "b" }).length, 2);
  assert.equal(filterMarkups(items, { kind: "issue", status: "all" }).length, 1);
  assert.equal(filterMarkups(items, { hiddenAuthors: new Set(["a"]) }).length, 2);
  assert.equal(filterMarkups(items, { hiddenKinds: new Set(["rect", "issue"]) }).length, 1);
});
test("ghostMarkups only open + other revisions", () => {
  const all = [
    { revisionId: "r1", status: "open" }, { revisionId: "r0", status: "open" },
    { revisionId: "r0", status: "resolved" },
  ];
  assert.deepEqual(ghostMarkups(all, "r1"), [{ revisionId: "r0", status: "open" }]);
});
test("buildRfiQuestion + projectCodeFromSlug", () => {
  const q = buildRfiQuestion({ drawingCode: "A-101", drawingTitle: "Plan", revisionLabel: "C", page: 2, body: " Beam clash ", at: { x: 0.25, y: 0.5 } });
  assert.ok(q.includes("A-101 Rev C, sheet 2, at 25% / 50%") && q.endsWith("Beam clash"));
  assert.ok(buildRfiQuestion({ drawingCode: "x", drawingTitle: "t", revisionLabel: "1", page: 1, body: null, at: { x: 0, y: 0 } }).includes("Clarification"));
  assert.equal(projectCodeFromSlug("villa-uluwatu-one"), "VILLAU");
  assert.equal(projectCodeFromSlug("---"), "PRJ");
});
import { cloudPath } from "../src/lib/development/drawings/markup-pure";
test("cloudPath is closed and scalloped", () => {
  const d = cloudPath(0, 0, 100, 60, 20);
  assert.ok(d.startsWith("M 0 0") && d.endsWith("Z"));
  assert.equal((d.match(/ A /g) ?? []).length, 5 + 3 + 5 + 3);
});
