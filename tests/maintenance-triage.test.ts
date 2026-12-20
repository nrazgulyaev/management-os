import test from "node:test";
import assert from "node:assert/strict";
import {
  suggestTriage,
  TRIAGE_TO_PRIORITY,
  compareByUrgency,
  formatSlaRemaining,
} from "../src/features/maintenance/triage-pure";
import { SLA_TARGET_MS } from "../src/features/maintenance/sla";

const s = (category: string, title: string, guestInHouse = false, description = "") =>
  suggestTriage({ category, title, description, guestInHouse });

test("gas / sparks / flooding are emergencies regardless of guests", () => {
  assert.equal(s("plumbing", "Gas leak in kitchen").level, "emergency");
  assert.equal(s("electrical", "Sparks from socket in bedroom").level, "emergency");
  assert.equal(s("electrical", "Korsleting di panel").level, "emergency");
  assert.equal(s("plumbing", "Pipa pecah, banjir di dapur").level, "emergency");
  assert.equal(s("other", "Bau gas dari kompor").level, "emergency");
});

test("no power: today when empty, emergency with guests", () => {
  assert.equal(s("electrical", "No power in villa").level, "today");
  assert.equal(s("electrical", "Mati listrik", true).level, "emergency");
});

test("security: broken lock escalates with guest in house", () => {
  assert.equal(s("other", "Front door lock broken").level, "today");
  assert.equal(s("other", "Kunci pintu rusak", true).level, "emergency");
});

test("water leak is at least today", () => {
  assert.equal(s("plumbing", "Water leak under sink").level, "today");
  assert.equal(s("plumbing", "Keran bocor").level, "today");
});

test("AC / pool pump depend on guest presence", () => {
  assert.equal(s("ac", "AC not working in master").level, "this_week");
  assert.equal(s("ac", "AC not working in master", true).level, "today");
  assert.equal(s("pool", "Pool pump making noise").level, "this_week");
  assert.equal(s("pool", "Pompa kolam mati", true).level, "today");
});

test("cosmetic is whenever; urgent keyword beats cosmetic", () => {
  assert.equal(s("furniture", "Scratch on dining table").level, "whenever");
  assert.equal(s("other", "Paint touch-up and ceiling leak").level, "today");
});

test("category default and reason text", () => {
  const r = s("landscaping", "Garden trimming");
  assert.equal(r.level, "whenever");
  assert.match(r.reason, /no guest/);
  assert.equal(s("structural", "Crack in wall").level, "this_week");
});

test("levels map onto existing SLA priorities", () => {
  assert.equal(TRIAGE_TO_PRIORITY.emergency, "p0");
  assert.equal(SLA_TARGET_MS[TRIAGE_TO_PRIORITY.today], 8 * 3600_000);
  assert.equal(SLA_TARGET_MS[TRIAGE_TO_PRIORITY.whenever], 14 * 86_400_000);
});

test("sort: open before closed, urgent first, least SLA time first", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  const t = (status: string, severity: string, reportedAt: string) => ({ status, severity, reportedAt });
  const list = [
    t("closed", "p0", "2026-12-20T10:00:00Z"),
    t("open", "p2", "2026-12-20T11:00:00Z"),
    t("open", "p0", "2026-12-20T11:30:00Z"),
    t("open", "p0", "2026-12-20T10:30:00Z"),
  ];
  list.sort((a, b) => compareByUrgency(a, b, now));
  assert.deepEqual(list.map((x) => `${x.status}/${x.severity}/${x.reportedAt.slice(11, 16)}`), [
    "open/p0/10:30",
    "open/p0/11:30",
    "open/p2/11:00",
    "closed/p0/10:00",
  ]);
});

test("formatSlaRemaining", () => {
  assert.equal(formatSlaRemaining(90 * 60_000), "1h 30m left");
  assert.equal(formatSlaRemaining(-30 * 60_000), "30m overdue");
});
