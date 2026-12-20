import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rankItems, countByKind, leadWaitingUrgency, repliedUrgency, taskUrgency, offerViewedUrgency,
  dealDeadlineUrgency, holdUrgency, dayDiff, ageLabel, leftLabel, debriefTitle, debriefBody,
  suggestedFollowUpDays, suggestedStatus, isDay, dueAtForDay, isDebriefOutcome, type MyDayItem,
} from "../src/lib/development/sales/my-day-pure";

const item = (key: string, kind: MyDayItem["kind"], urgency: number): MyDayItem => ({
  key, kind, title: key, detail: "", href: null, urgency, late: false, leadRoleId: null, leadStatus: null, leadName: null, taskId: null, unassigned: false,
});

test("rank: highest urgency first, key breaks ties", () => {
  const r = rankItems([item("b", "task", 5), item("a", "task", 5), item("c", "replied", 9)]);
  assert.deepEqual(r.map((i) => i.key), ["c", "a", "b"]);
});

test("countByKind counts every kind including zero", () => {
  const c = countByKind([item("a", "task", 1), item("b", "task", 1), item("c", "replied", 1)]);
  assert.equal(c.task, 2);
  assert.equal(c.replied, 1);
  assert.equal(c.hold_expiring, 0);
});

test("breached lead outranks any task; longer wait ranks higher", () => {
  assert.ok(leadWaitingUrgency(31, 30) > taskUrgency("2026-01-01", "2026-03-01", "high"));
  assert.ok(leadWaitingUrgency(120, 30) > leadWaitingUrgency(31, 30));
  assert.ok(leadWaitingUrgency(29, 30) < 1000);
  assert.ok(leadWaitingUrgency(29, 30) > leadWaitingUrgency(5, 30));
});

test("task urgency: overdue > due today; priority nudges", () => {
  assert.ok(taskUrgency("2026-12-01", "2026-12-02", "normal") > taskUrgency("2026-12-02", "2026-12-02", "high"));
  assert.ok(taskUrgency("2026-12-02", "2026-12-02", "high") > taskUrgency("2026-12-02", "2026-12-02", "low"));
  assert.ok(taskUrgency("2026-11-01", "2026-12-02", "normal") > taskUrgency("2026-12-01", "2026-12-02", "normal"));
});

test("replied cools with age, deal overdue is top, nearer deadline higher", () => {
  assert.ok(repliedUrgency(1) > repliedUrgency(100));
  assert.ok(dealDeadlineUrgency(0, true) > dealDeadlineUrgency(0, false));
  assert.ok(dealDeadlineUrgency(1, false) > dealDeadlineUrgency(4, false));
  assert.ok(holdUrgency(-3) > holdUrgency(10));
  assert.ok(holdUrgency(2) > holdUrgency(40));
  assert.ok(offerViewedUrgency(1) > offerViewedUrgency(60));
});

test("day helpers", () => {
  assert.equal(dayDiff("2026-12-01", "2026-12-03"), 2);
  assert.equal(dayDiff("2026-12-03", "2026-12-01"), -2);
  assert.ok(isDay("2026-02-28"));
  assert.ok(!isDay("2026-02-30"));
  assert.ok(!isDay("26-02-01"));
  assert.equal(dueAtForDay("2026-12-05").toISOString(), "2026-12-05T01:00:00.000Z");
});

test("labels", () => {
  assert.equal(ageLabel(0.2), "just now");
  assert.equal(ageLabel(5.9), "5 h ago");
  assert.equal(ageLabel(50), "2 d ago");
  assert.equal(leftLabel(-1), "expired");
  assert.equal(leftLabel(30), "1 d left");
});

test("debrief helpers", () => {
  assert.equal(debriefTitle("no_answer"), "Call: no answer");
  assert.equal(debriefBody("  ", ""), null);
  assert.equal(debriefBody("Liked unit 4", "Send floor plan"), "Liked unit 4\n\nNext step: Send floor plan");
  assert.equal(suggestedFollowUpDays("no_answer"), 1);
  assert.equal(suggestedFollowUpDays("wrong_number"), null);
  assert.equal(suggestedStatus("not_interested"), "lost");
  assert.equal(suggestedStatus("voicemail"), null);
  assert.ok(isDebriefOutcome("reached"));
  assert.ok(!isDebriefOutcome("hung_up"));
});
