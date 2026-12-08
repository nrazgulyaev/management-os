/**
 * Preventive calendar — occurrence projection uses the generators' cadence
 * maths, overdue items surface once on today, month grid is Monday-first.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isValidMonth,
  monthGrid,
  projectOccurrences,
  shiftMonth,
  type PreventiveItem,
} from "../src/features/operations/preventive-calendar";

const item = (o: Partial<PreventiveItem>): PreventiveItem => ({
  id: "x",
  source: "schedule",
  name: "Pool service",
  villaCode: "V1",
  projectName: null,
  priority: "normal",
  frequency: "weekly",
  intervalDays: null,
  nextDue: "2026-12-10",
  href: "/x",
  ...o,
});

test("weekly schedule projects every 7 days inside the window", () => {
  const occ = projectOccurrences([item({})], "2026-12-01", "2026-12-31", "2026-12-01");
  assert.deepEqual(
    occ.map((o) => o.date),
    ["2026-12-10", "2026-12-17", "2026-12-24", "2026-12-31"],
  );
  assert.ok(occ.every((o) => !o.overdue));
});

test("monthly schedule steps by calendar month (clamped), not 30 days", () => {
  const occ = projectOccurrences(
    [item({ frequency: "monthly", nextDue: "2027-01-31" })],
    "2027-01-01",
    "2027-04-30",
    "2027-01-01",
  );
  assert.equal(occ[0].date, "2027-01-31");
  assert.equal(occ[1].date.slice(0, 7), "2027-02");
  assert.equal(occ.length, 4);
});

test("villa plan uses fixed-day intervals (twice_weekly = 4 days)", () => {
  const occ = projectOccurrences(
    [item({ source: "plan", frequency: "twice_weekly", nextDue: "2026-12-01" })],
    "2026-12-01",
    "2026-12-12",
    "2026-12-01",
  );
  assert.deepEqual(
    occ.map((o) => o.date),
    ["2026-12-01", "2026-12-05", "2026-12-09"],
  );
});

test("overdue item shows once on today, then continues its cadence", () => {
  const occ = projectOccurrences(
    [item({ nextDue: "2026-11-20" })],
    "2026-12-01",
    "2026-12-31",
    "2026-12-08",
  );
  assert.equal(occ[0].date, "2026-12-08");
  assert.equal(occ[0].overdue, true);
  // missed slots (11-27, 12-04) are not listed; next real slot is 12-11
  assert.deepEqual(
    occ.slice(1).map((o) => o.date),
    ["2026-12-11", "2026-12-18", "2026-12-25"],
  );
});

test("overdue item outside the viewed month is not pinned there", () => {
  const occ = projectOccurrences(
    [item({ nextDue: "2026-11-20", frequency: "yearly" })],
    "2027-02-01",
    "2027-02-28",
    "2026-12-08",
  );
  assert.equal(occ.length, 0);
});

test("custom without interval and bad dates do not throw or loop", () => {
  const occ = projectOccurrences(
    [
      item({ frequency: "custom", intervalDays: null, nextDue: "2026-12-05" }),
      item({ id: "bad", nextDue: "not-a-date" }),
    ],
    "2026-12-01",
    "2026-12-31",
    "2026-12-01",
  );
  assert.deepEqual(occ.map((o) => o.date), ["2026-12-05"]);
});

test("monthGrid is Monday-first and covers the whole month", () => {
  const g = monthGrid("2026-12"); // Dec 1 2026 is a Tuesday
  assert.equal(g.first, "2026-11-30");
  assert.ok(g.weeks.every((w) => w.length === 7));
  assert.ok(g.last >= "2026-12-31");
  const feb = monthGrid("2027-02");
  assert.equal(feb.weeks.flat().filter((d) => d.startsWith("2027-02")).length, 28);
});

test("month helpers", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(isValidMonth("2026-13"), false);
  assert.equal(isValidMonth("2026-07"), true);
  assert.equal(isValidMonth(undefined), false);
});

test("calendar page is linked and reads org-scoped services", () => {
  const page = readFileSync(
    "src/app/(dashboard)/dashboard/operations/preventive/calendar/page.tsx",
    "utf8",
  );
  assert.match(page, /listPreventiveSchedules\(/);
  assert.match(page, /listVillaMaintenancePlans\(/);
  const list = readFileSync("src/app/(dashboard)/dashboard/operations/preventive/page.tsx", "utf8");
  assert.match(list, /\/dashboard\/operations\/preventive\/calendar/);
});
