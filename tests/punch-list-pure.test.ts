import test from "node:test";
import assert from "node:assert/strict";
import {
  canTransition, isRejection, isOverdue, parseBulkLines, toCsv, summarizeGate, genPunchCode,
} from "../src/lib/development/punch-list/punch-pure";

test("transitions", () => {
  assert.ok(canTransition("open", "in_progress"));
  assert.ok(canTransition("ready_for_review", "open"));
  assert.ok(canTransition("ready_for_review", "closed"));
  assert.ok(!canTransition("in_progress", "closed"));
  assert.ok(!canTransition("open", "closed"));
  assert.ok(!canTransition("closed", "in_progress"));
  assert.ok(canTransition("closed", "open"));
  assert.ok(!canTransition("bogus", "open"));
  assert.ok(isRejection("ready_for_review", "open"));
  assert.ok(!isRejection("in_progress", "open"));
});

test("overdue", () => {
  assert.ok(isOverdue("2026-01-01", "open", "2026-02-01"));
  assert.ok(!isOverdue("2026-01-01", "closed", "2026-02-01"));
  assert.ok(!isOverdue("2026-02-01", "open", "2026-02-01"));
  assert.ok(!isOverdue(null, "open", "2026-02-01"));
});

test("bulk parse", () => {
  const r = parseBulkLines("Master bath | Cracked tile | Tiling\n- Loose handle\n\n 2) Kitchen | Paint chip | nonsense\n | \nHall | ");
  assert.equal(r.lines.length, 3);
  assert.deepEqual(r.lines[0], { location: "Master bath", description: "Cracked tile", trade: "tiling" });
  assert.deepEqual(r.lines[1], { location: null, description: "Loose handle", trade: null });
  assert.equal(r.lines[2].trade, null);
  assert.equal(r.skipped, 2);
  assert.equal(parseBulkLines("a\nb\nc", 2).lines.length, 2);
});

test("csv escaping + formula guard", () => {
  assert.equal(toCsv(["a", "b"], [["x,y", 'q"r'], ["=cmd", null]]), 'a,b\r\n"x,y","q""r"\r\n\'=cmd,');
});

test("gate summary", () => {
  assert.equal(summarizeGate([{ status: "closed", priority: "high" }]).message, null);
  const g = summarizeGate([{ status: "open", priority: "critical" }, { status: "ready_for_review", priority: "low" }, { status: "closed", priority: "low" }]);
  assert.equal(g.open, 2); assert.equal(g.critical, 1); assert.equal(g.readyForReview, 1);
  assert.equal(g.message, "Handover with 2 open snags (1 critical)");
});

test("code shape", () => assert.match(genPunchCode(), /^PL-[0-9A-Z]{5}$/));
