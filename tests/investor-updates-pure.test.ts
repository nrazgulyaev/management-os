import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTalkingPoints,
  canApprove,
  canEdit,
  canSend,
  factsLines,
  lastCompletedQuarter,
  numberTokens,
  quarterPeriod,
  renderAll,
  renderUpdate,
  unknownNumbers,
  validateBodies,
  type UpdateFacts,
} from "../src/lib/development/investor-updates/update-pure";

const facts = (over: Partial<UpdateFacts> = {}): UpdateFacts => ({
  v: 1,
  projectName: "Ocean Villas",
  projectStatus: "active",
  handoverTarget: "2027-06-30",
  period: quarterPeriod(2026, 3),
  generatedAt: "2026-10-02T00:00:00.000Z",
  milestones: {
    total: 10, done: 4, inProgress: 3, atRisk: 1, overdue: 2,
    completedInPeriod: [{ name: "Foundation", date: "2026-08-15" }],
    upcoming: [{ name: "Roof", date: "2026-11-30", status: "planned" }],
    overdueList: [{ name: "Permit", date: "2026-07-01" }],
  },
  budget: { budgetedMinor: 200_000_000, spentToDateMinor: 123_456_700, spentInPeriodMinor: 50_000_000 },
  sales: { totalUnits: 8, signedInPeriod: 2, signedValueInPeriodMinor: 90_000_000, signedTotal: 5, signedValueTotalMinor: 250_000_000, receiptsInPeriodMinor: 30_000_000, activeReservations: 1 },
  capital: { committedMinor: 500_000_000, receivedInPeriodMinor: 100_000_000, receivedToDateMinor: 300_000_000, outstandingCount: 1, outstandingMinor: 20_000_000, distributionsInPeriodCount: 0, distributionsInPeriodMinor: 0, distributionsToDateMinor: 10_000_000 },
  risks: { openCount: 2, top: [{ title: "Rain delays", score: 12, mitigation: "planned" }] },
  decisions: [{ title: "Switch roof supplier", date: "2026-09-02" }],
  ...over,
});

test("quarterPeriod bounds", () => {
  assert.deepEqual(quarterPeriod(2026, 1), { year: 2026, quarter: 1, label: "Q1 2026", start: "2026-01-01", end: "2026-03-31" });
  assert.equal(quarterPeriod(2026, 4).end, "2026-12-31");
  assert.equal(quarterPeriod(2024, 1).end, "2024-03-31");
  assert.throws(() => quarterPeriod(2026, 5));
  assert.throws(() => quarterPeriod(1999, 1));
});

test("lastCompletedQuarter", () => {
  assert.deepEqual(lastCompletedQuarter(new Date("2026-12-20T00:00:00Z")), { year: 2026, quarter: 3 });
  assert.deepEqual(lastCompletedQuarter(new Date("2027-01-05T00:00:00Z")), { year: 2026, quarter: 4 });
});

test("template draft only contains facts, in 3 languages", () => {
  const all = renderAll(facts());
  for (const l of ["en", "ru", "id"] as const) {
    const t = all[l];
    assert.ok(t.title.includes("Ocean Villas"));
    assert.ok(t.body.includes("$1,234,567"), `${l} spent`);
    assert.ok(t.body.includes("$2,000,000"), `${l} budget`);
    assert.ok(t.body.includes("Foundation") && t.body.includes("Roof") && t.body.includes("Permit"));
    assert.ok(t.body.includes("Rain delays") && t.body.includes("Switch roof supplier"));
    assert.deepEqual(unknownNumbers(t.body, t.body), []);
  }
  assert.ok(validateBodies(all));
});

test("every number in the body is traceable to the facts block", () => {
  const f = facts();
  const factText = factsLines(f).map((l) => `${l.label} ${l.value}`).join("\n") + `\n${f.projectName} ${f.period.label}`;
  const bad = unknownNumbers(renderUpdate(f, "en").body, factText);
  assert.deepEqual(bad, []);
});

test("empty project renders honest empty states, no invented numbers", () => {
  const f = facts({
    milestones: { total: 0, done: 0, inProgress: 0, atRisk: 0, overdue: 0, completedInPeriod: [], upcoming: [], overdueList: [] },
    budget: { budgetedMinor: 0, spentToDateMinor: 0, spentInPeriodMinor: 0 },
    sales: { totalUnits: 0, signedInPeriod: 0, signedValueInPeriodMinor: 0, signedTotal: 0, signedValueTotalMinor: 0, receiptsInPeriodMinor: 0, activeReservations: 0 },
    capital: { committedMinor: 0, receivedInPeriodMinor: 0, receivedToDateMinor: 0, outstandingCount: 0, outstandingMinor: 0, distributionsInPeriodCount: 0, distributionsInPeriodMinor: 0, distributionsToDateMinor: 0 },
    risks: { openCount: 0, top: [] }, decisions: [], handoverTarget: null,
  });
  const body = renderUpdate(f, "en").body;
  assert.ok(body.includes("No milestones are recorded"));
  assert.ok(body.includes("No budget has been set up"));
  assert.ok(body.includes("No open risks"));
  assert.ok(body.includes("No contracts were signed"));
});

test("number guard: AI text may not add numbers", () => {
  const src = "Spend is $1,234,567 across 4 of 10 milestones (2026-08-15).";
  assert.deepEqual(unknownNumbers("We spent $1,234,567; 4 of 10 milestones done by 2026-08-15.", src), []);
  assert.deepEqual(unknownNumbers("We spent $1,234,568.", src), ["1234568"]);
  assert.deepEqual(unknownNumbers("Growth of 17%", src), ["17"]);
  assert.deepEqual(numberTokens("1. First\n2. Second $5,000."), ["5000"]);
});

test("workflow gates", () => {
  assert.ok(canApprove("draft") && canApprove("edited") && !canApprove("approved") && !canApprove("sent"));
  assert.ok(canSend("approved") && !canSend("draft") && !canSend("edited") && !canSend("sent"));
  assert.ok(canEdit("approved") && !canEdit("sent"));
});

test("talking points: rules, priority, cap at 3", () => {
  const base = { overdueCalls: [], dueSoonCalls: [], lastDistribution: null, openRequests: [], kycStatus: "approved", unreadUpdates: [] };
  assert.deepEqual(buildTalkingPoints(base), []);
  const pts = buildTalkingPoints({
    ...base,
    overdueCalls: [{ projectName: "Ocean Villas", drawdownNumber: 2, amountMinor: 5_000_000, daysOverdue: 12 }],
    openRequests: [{ code: "REQ-1", type: "withdrawal", submittedAt: "2026-12-01", daysOpen: 19 }],
    lastDistribution: { projectName: "Ocean Villas", amountMinor: 1_000_000, date: "2026-12-10", daysAgo: 10 },
    kycStatus: "submitted",
  });
  assert.equal(pts.length, 3);
  assert.ok(pts[0].includes("12 days overdue") && pts[0].includes("$50,000"));
  assert.ok(pts[1].includes("REQ-1"));
  assert.ok(pts[2].includes("distribution of $10,000"));
  assert.deepEqual(buildTalkingPoints({ ...base, lastDistribution: { projectName: null, amountMinor: 100, date: "2025-01-01", daysAgo: 400 } }), []);
});
