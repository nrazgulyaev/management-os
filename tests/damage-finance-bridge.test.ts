/**
 * Phase 4 #4 — damage report → finance bridge. A resolved damage report kept
 * its repair cost on the report only; nothing reached expenses, revenue, the
 * guest folio or the owner statement.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  minorToMajorString,
  planDamagePosting,
  type DamagePostingInput,
} from "../src/features/operations/damage-finance-plan";

const read = (p: string) => readFileSync(p, "utf8");
const base: DamagePostingInput = {
  status: "repaired",
  actualCostMinor: BigInt(12550),
  ownerChargeable: true,
  bookingId: null,
  expenseLineId: null,
  recoveryRevenueLineId: null,
  bookingChargeId: null,
};

test("repaired with a cost → owner-borne expense, no guest recovery", () => {
  const p = planDamagePosting(base);
  assert.deepEqual(p, { expense: "create", recovery: "none", folio: "none", costBearer: "owner" });
});

test("not owner-chargeable → management bears the expense (company P&L only)", () => {
  assert.equal(planDamagePosting({ ...base, ownerChargeable: false }).costBearer, "management");
});

test("no cost / zero cost / review statuses post nothing", () => {
  for (const s of ["open", "under_review", "approved", "waived", "closed"]) {
    const p = planDamagePosting({ ...base, status: s });
    assert.equal(p.expense, "none", s);
    assert.equal(p.recovery, "none", s);
  }
  assert.equal(planDamagePosting({ ...base, actualCostMinor: null }).expense, "none");
  assert.equal(planDamagePosting({ ...base, actualCostMinor: BigInt(0) }).expense, "none");
});

test("charged on a booking → expense + recovery revenue + folio line", () => {
  const p = planDamagePosting({ ...base, status: "charged", bookingId: "b1" });
  assert.deepEqual(p, { expense: "create", recovery: "create", folio: "create", costBearer: "owner" });
  const noBooking = planDamagePosting({ ...base, status: "charged" });
  assert.equal(noBooking.recovery, "create");
  assert.equal(noBooking.folio, "none");
});

test("already posted → update the linked rows, never create a second time", () => {
  const p = planDamagePosting({
    ...base,
    status: "charged",
    bookingId: "b1",
    expenseLineId: "e1",
    recoveryRevenueLineId: "r1",
    bookingChargeId: "c1",
  });
  assert.deepEqual(p, { expense: "update", recovery: "update", folio: "update", costBearer: "owner" });
  // charged → closed keeps the posted rows in sync, does not re-post.
  const closed = planDamagePosting({ ...base, status: "closed", expenseLineId: "e1", recoveryRevenueLineId: "r1" });
  assert.equal(closed.expense, "update");
  assert.equal(closed.recovery, "update");
});

test("minor → major string for the numeric folio amount", () => {
  assert.equal(minorToMajorString(BigInt(12550)), "125.50");
  assert.equal(minorToMajorString(BigInt(5)), "0.05");
  assert.equal(minorToMajorString(BigInt(-1999)), "-19.99");
});

test("0192 adds the link columns, additive + idempotent", () => {
  const sql = read("drizzle/0192_damage_finance_links.sql");
  for (const col of ["expense_line_id", "recovery_revenue_line_id", "booking_charge_id"]) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS ${col} uuid`));
  }
  assert.doesNotMatch(sql, /DROP|NOT NULL/);
});

test("resolve action posts inside one transaction under a row lock", () => {
  const action = read("src/features/operations/actions.ts");
  const fn = action.slice(action.indexOf("export async function resolveDamageReportAction"));
  assert.match(fn.slice(0, 2500), /damageReportBelongsToOrg\(db, peek, organizationId\)[\s\S]+resolveDamageReportTx\(db,/);
  const core = read("src/features/operations/damage-finance.ts");
  const body = core.slice(core.indexOf("export async function resolveDamageReportTx"));
  assert.match(body, /db\.transaction\(async \(tx\)/);
  assert.match(body, /\.for\("update"\)/);
  assert.match(body, /canTransition\(DAMAGE_REPORT_TRANSITIONS/);
  assert.match(body, /postDamageToFinance\(tx, after/);
  assert.match(body, /findLockingPeriod/);
});

test("edit refuses to change posted fields and re-homing to another org", () => {
  const src = read("src/features/operations/actions.ts");
  const start = src.indexOf("export async function editDamageReportAction");
  const fn = src.slice(start, src.indexOf("export async function archiveDamageReportAction"));
  assert.match(fn, /already posted to finance/);
  assert.match(fn, /damageReportBelongsToOrg\(db, nextAnchors, organizationId\)/);
});
