import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_VILLA_TEMPLATE, validateTemplateItems, scoreInspection, completionBlockers,
  turnoverStatusAfterInspection, inspectBufferMinutes, passRate, PASS_THRESHOLD_PCT,
} from "../src/features/operations/inspection-pure";
import { evaluateTurnoverSla } from "../src/features/operations/turnover-sla-pure";

test("default template is valid and has no duplicates", () => {
  const v = validateTemplateItems(DEFAULT_VILLA_TEMPLATE.items);
  assert.equal(v.ok, true);
  assert.ok(DEFAULT_VILLA_TEMPLATE.items.length >= 15);
});

test("template validation rejects bad input", () => {
  assert.equal(validateTemplateItems("x").ok, false);
  assert.equal(validateTemplateItems([]).ok, false);
  assert.equal(validateTemplateItems([{ area: "", label: "a", severity: "minor" }]).ok, false);
  assert.equal(validateTemplateItems([{ area: "A", label: "a", severity: "huge" }]).ok, false);
  const dup = { area: "A", label: "x", severity: "minor" };
  assert.equal(validateTemplateItems([dup, { ...dup, area: "a", label: "X" }]).ok, false);
  const ok = validateTemplateItems([{ area: " A ", label: " x ", severity: "minor", photoRequired: true }]);
  assert.ok(ok.ok && ok.items[0].area === "A" && ok.items[0].photoRequired);
});

test("scoring: weighted, N/A and pending excluded, critical fail always fails", () => {
  const s = scoreInspection([
    { severity: "minor", result: "pass" }, { severity: "major", result: "pass" },
    { severity: "critical", result: "pass" }, { severity: "major", result: "na" }, { severity: "minor", result: "pending" },
  ]);
  assert.equal(s.scorePct, 100); assert.equal(s.result, "passed"); assert.equal(s.na, 1); assert.equal(s.pending, 1);
  const f = scoreInspection([{ severity: "minor", result: "fail" }, { severity: "critical", result: "pass" }, { severity: "major", result: "pass" }, { severity: "major", result: "pass" }]);
  // pass weight 8, fail 1 -> 89% < 90 -> failed
  assert.equal(f.scorePct, 89); assert.equal(f.result, "failed"); assert.ok(f.scorePct! < PASS_THRESHOLD_PCT);
  const many = Array.from({ length: 10 }, () => ({ severity: "major" as const, result: "pass" as const }));
  assert.equal(scoreInspection([...many, { severity: "minor", result: "fail" }]).result, "passed"); // 20/21 = 95%
  assert.equal(scoreInspection([...many, { severity: "critical", result: "fail" }]).result, "failed");
  assert.equal(scoreInspection([{ severity: "minor", result: "na" }]).scorePct, null);
  assert.equal(scoreInspection([{ severity: "minor", result: "na" }]).result, "failed");
});

test("completion blockers: unanswered and missing required photos", () => {
  const it = (o: object) => ({ severity: "major" as const, result: "pass" as const, photoRequired: false, hasPhoto: false, label: "L", ...o });
  assert.deepEqual(completionBlockers([it({})]), []);
  assert.equal(completionBlockers([it({ result: "pending" })]).length, 1);
  assert.match(completionBlockers([it({ photoRequired: true, label: "Pool" })])[0], /Pool/);
  assert.deepEqual(completionBlockers([it({ photoRequired: true, result: "na" })]), []);
});

test("turnover status after inspection respects manual board moves", () => {
  assert.equal(turnoverStatusAfterInspection("inspection", "passed"), "done");
  assert.equal(turnoverStatusAfterInspection("inspection", "failed"), "in-progress");
  assert.equal(turnoverStatusAfterInspection("todo", "passed"), null);
  assert.equal(turnoverStatusAfterInspection("done", "failed"), null);
});

test("inspect buffer: default under 5 samples, else median+15 clamped", () => {
  assert.equal(inspectBufferMinutes([30, 30]), 60);
  assert.equal(inspectBufferMinutes([10, 10, 10, 10, 10]), 25);
  assert.equal(inspectBufferMinutes([5, 5, 5, 5, 5]), 20);
  assert.equal(inspectBufferMinutes([200, 200, 200, 200, 200]), 120);
  assert.equal(inspectBufferMinutes([20, 30, 40, 50, 60, 500]), 55);
});

test("pass rate", () => {
  assert.equal(passRate([]), null);
  assert.equal(passRate(["passed", "failed", "passed", "passed"]), 75);
});

test("SLA: measured buffer shifts the inspection deadline; failed inspection flags", () => {
  const policy = { checkoutTime: "11:00", checkinTime: "14:00", minTurnoverMinutes: 180 };
  const at = (hhmm: string) => new Date(`2026-12-21T${hhmm}:00+08:00`);
  const base = { turnoverId: "t", villaId: "v", villaCode: "V1", turnoverDate: "2026-12-21", status: "inspection" as const, startedAt: null, sameDayArrival: true };
  assert.equal(evaluateTurnoverSla(base, policy, at("13:00"))?.state, "inspection_pending"); // default 60
  assert.equal(evaluateTurnoverSla(base, policy, at("13:00"), 25), null); // quick inspectors: deadline 13:35
  assert.equal(evaluateTurnoverSla(base, policy, at("13:40"), 25)?.state, "inspection_pending");
  const failed = evaluateTurnoverSla({ ...base, status: "in-progress", inspectionResult: "failed", inspectedAt: at("11:50") }, policy, at("12:00"));
  assert.equal(failed?.state, "failed_inspection"); assert.equal(failed?.severity, "high");
  assert.equal(evaluateTurnoverSla({ ...base, status: "done", inspectionResult: "passed", inspectedAt: at("12:00") }, policy, at("13:30")), null);
});
