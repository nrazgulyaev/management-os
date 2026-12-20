/**
 * Dev OS Deal Room — pure logic: Indonesian business-day maths (weekends,
 * national holidays, cuti bersama, org closed days), stage gates, auto items
 * from contract facts, hard locks (keys only after AJB), hidden items.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  addBusinessDays,
  baliToday,
  buildDealRoom,
  businessDaysBetween,
  describeCountdown,
  isBusinessDay,
  type DealFacts,
} from "../src/lib/development/sales/deal-room-pure";

test("business days skip weekends, holidays and cuti bersama", () => {
  // Christmas week 2026: 24 Dec cuti, 25 Dec holiday, 26–27 weekend.
  assert.equal(businessDaysBetween("2026-12-21", "2026-12-28"), 3);
  assert.equal(businessDaysBetween("2026-12-28", "2026-12-21"), -3);
  assert.equal(addBusinessDays("2026-12-23", 1), "2026-12-28");
  // Nyepi + Eid 2026: 18 cuti, 19 Nyepi, 20 cuti, 21–22 weekend, 23–24 cuti.
  assert.equal(businessDaysBetween("2026-03-17", "2026-03-25"), 1);
  assert.equal(isBusinessDay("2026-03-19"), false);
  assert.equal(isBusinessDay("2026-03-25"), true);
  // Eid 2027 block.
  assert.equal(addBusinessDays("2027-03-05", 1), "2027-03-16");
  // Org closed day (e.g. Galungan) is skipped too.
  assert.equal(businessDaysBetween("2026-12-14", "2026-12-18", new Set(["2026-12-16"])), 3);
  assert.equal(businessDaysBetween("2026-12-14", "2026-12-14"), 0);
});

test("Bali date is UTC+8", () => {
  assert.equal(baliToday(new Date("2026-12-20T17:00:00Z")), "2026-12-21");
  assert.equal(baliToday(new Date("2026-12-20T15:59:00Z")), "2026-12-20");
});

test("countdown wording", () => {
  assert.equal(describeCountdown("2026-12-28", "2026-12-21", 3), "in 3 business days");
  assert.equal(describeCountdown("2026-12-21", "2026-12-21", 0), "due today");
  assert.equal(describeCountdown("2026-12-19", "2026-12-21", -1), "1 business day overdue");
  assert.equal(describeCountdown("2026-12-26", "2026-12-24", 0), "due before the next business day");
});

const base = (over: Partial<DealFacts> = {}): DealFacts => ({
  groupStatus: "partial_signed",
  completedAt: null,
  reservation: { status: "converted_to_contract", paidAt: "2026-11-01T02:00:00Z", expiresAt: null },
  parts: [{ status: "signed" }, { status: "signed" }, { status: "pending_signature" }],
  milestones: [
    { id: "m1", sequence: 1, name: "Deposit 30%", amountUsdMinor: 1, dueDate: "2026-12-17", status: "invoiced", paidAt: null },
    { id: "m2", sequence: 2, name: "Structure 40%", amountUsdMinor: 1, dueDate: "2027-03-01", status: "pending", paidAt: null },
    { id: "m3", sequence: 3, name: "Waived", amountUsdMinor: 1, dueDate: null, status: "waived", paidAt: null },
  ],
  handoverStatus: null,
  manual: [],
  ...over,
});

test("auto items + sequential gates", () => {
  const r = buildDealRoom(base({ manual: [
    { itemKey: "res_id_copy", stage: "reservation", label: null, dueDate: null, note: null, doneAt: "2026-11-01T00:00:00Z" },
    { itemKey: "res_form", stage: "reservation", label: null, dueDate: null, note: null, doneAt: "2026-11-01T00:00:00Z" },
  ] }), "2026-12-21");
  const st = Object.fromEntries(r.stages.map((s) => [s.key, s]));
  assert.equal(st.reservation.status, "done");
  assert.equal(st.agreement.status, "active");
  assert.equal(r.current, "agreement");
  assert.equal(st.payments.status, "waiting");
  assert.equal(st.payments.waitingOn, "Sale agreement (PPJB)");
  assert.match(st.agreement.items[0].label, /2\/3/);
  // Waived milestone is not a step; the overdue deposit is a key date.
  assert.equal(st.payments.items.length, 2);
  assert.equal(r.keyDates[0].label, "Deposit 30%");
  assert.equal(r.keyDates[0].overdue, true);
  assert.equal(r.overdueCount, 1);
  assert.equal(r.keyDates[0].bizDaysLeft, -2);
});

test("keys & originals are hard-locked; optional mgmt handover never blocks", () => {
  const r = buildDealRoom(base(), "2026-12-21");
  const items = r.stages.flatMap((s) => s.items);
  assert.match(items.find((i) => i.key === "ho_keys")!.lockedReason!, /AJB/);
  assert.match(items.find((i) => i.key === "agr_originals")!.lockedReason!, /sale agreement/);
  assert.equal(items.find((i) => i.key === "deed_notary")!.lockedReason, null);

  const done = buildDealRoom(
    base({
      groupStatus: "completed",
      completedAt: "2027-06-01T00:00:00Z",
      parts: [{ status: "signed" }],
      milestones: [{ id: "m1", sequence: 1, name: "All", amountUsdMinor: 1, dueDate: null, status: "paid", paidAt: "2027-05-01T00:00:00Z" }],
      manual: ["res_id_copy", "res_form", "agr_draft_sent", "agr_review", "agr_originals", "deed_notary", "deed_title_check", "deed_draft", "deed_booked", "ho_snag", "ho_keys", "ho_utilities"]
        .map((k) => ({ itemKey: k, stage: "x", label: null, dueDate: null, note: null, doneAt: "2027-06-02T00:00:00Z" })),
    }),
    "2027-06-03",
  );
  assert.equal(done.current, "closed");
  assert.equal(done.done, done.total);
  assert.equal(done.stages.flatMap((s) => s.items).find((i) => i.key === "ho_keys")!.lockedReason, null);
});

test("hidden template items, custom items, no-instalment contracts", () => {
  const r = buildDealRoom(
    base({
      milestones: [],
      reservation: null,
      manual: [
        { itemKey: "res_form", stage: "reservation", label: null, dueDate: null, note: null, doneAt: null, removedAt: "2026-12-01T00:00:00Z" },
        { itemKey: "custom:11111111-1111-1111-1111-111111111111", stage: "deed", label: "Bank letter", dueDate: "2026-12-28", note: null, doneAt: null },
      ],
    }),
    "2026-12-21",
  );
  const st = Object.fromEntries(r.stages.map((s) => [s.key, s]));
  assert.deepEqual(st.reservation.hidden.map((h) => h.key), ["res_form"]);
  assert.equal(st.reservation.items.length, 1); // no reservation → only the ID copy step
  assert.equal(st.payments.status, "not_applicable");
  const custom = st.deed.items.find((i) => i.kind === "custom")!;
  assert.equal(custom.label, "Bank letter");
  assert.equal(custom.bizDaysLeft, 3);
});

test("actions take org from the session and re-check the deal", () => {
  const src = readFileSync("src/lib/development/server/sales/deal-room-actions.ts", "utf8");
  assert.match(src, /await requireOrgId\(\)/);
  assert.match(src, /ownedLiveGroup/);
  assert.match(src, /lockedReason/);
  assert.doesNotMatch(src, /organizationId:\s*z\./);
});
