import { test } from "node:test";
import assert from "node:assert/strict";
import {
  explainPayoutBlockers,
  type PayoutBlockerInput,
} from "../src/features/finance/payout-blockers-pure";

const base = (o: Partial<PayoutBlockerInput> = {}): PayoutBlockerInput => ({
  statementId: "s1",
  statement: { status: "approved", ownerState: "acknowledged", netPayoutMinor: 100_000, currency: "USD", ownerId: "o1" },
  period: { label: "Nov 2026", status: "closed" },
  lines: [{ id: "L1aaaaaaaa", status: "approved", amountMinor: 100_000, currency: "USD", payoutMethodId: "m1", payoutBatchId: null, scheduledFor: null }],
  batches: [],
  ownerPayoutMethods: [{ id: "m1", currency: "USD" }],
  today: "2026-12-20",
  ...o,
});
const row = (r: ReturnType<typeof explainPayoutBlockers>, id: string) => r.rows.find((x) => x.id === id);

test("clean approved statement with approved line is ready", () => {
  const r = explainPayoutBlockers(base());
  assert.equal(r.verdict, "ready");
  assert.equal(r.rows.filter((x) => x.status === "blocked").length, 0);
});

test("draft / issued statement is blocked on approval", () => {
  for (const status of ["draft", "issued"]) {
    const r = explainPayoutBlockers(base({ statement: { ...base().statement, status } }));
    assert.equal(r.verdict, "blocked");
    assert.equal(row(r, "statement_status")?.status, "blocked");
  }
});

test("voided statement", () => {
  const r = explainPayoutBlockers(base({ statement: { ...base().statement, status: "voided" } }));
  assert.equal(r.verdict, "voided");
});

test("disputed statement blocks, links to disputes, and is enforced", () => {
  const r = explainPayoutBlockers(base({ statement: { ...base().statement, ownerState: "disputed" } }));
  const d = row(r, "dispute")!;
  assert.equal(d.status, "blocked");
  assert.equal(d.enforced, true);
  assert.equal(d.fix?.href, "/dashboard/finance/disputes");
  assert.equal(r.verdict, "blocked");
});

test("no payout line -> blocked, with link to payouts", () => {
  const r = explainPayoutBlockers(base({ lines: [] }));
  assert.equal(row(r, "line_exists")?.status, "blocked");
  assert.equal(r.verdict, "blocked");
});

test("all lines cancelled -> blocked (enforced)", () => {
  const r = explainPayoutBlockers(base({ lines: [{ ...base().lines[0], status: "cancelled" }] }));
  assert.equal(row(r, "line_exists")?.status, "blocked");
});

test("pending line needs approval; failed line is blocked", () => {
  const pending = explainPayoutBlockers(base({ lines: [{ ...base().lines[0], status: "pending" }] }));
  assert.equal(row(pending, "line_L1aaaaaaaa_status")?.status, "blocked");
  const failed = explainPayoutBlockers(base({ lines: [{ ...base().lines[0], status: "failed" }] }));
  assert.equal(row(failed, "line_L1aaaaaaaa_status")?.status, "blocked");
});

test("batch states: draft blocked, cancelled blocked, approved with pending siblings blocked, approved ok", () => {
  const withBatch = (b: Partial<PayoutBlockerInput["batches"][number]>) =>
    explainPayoutBlockers(base({
      lines: [{ ...base().lines[0], payoutBatchId: "b1" }],
      batches: [{ id: "b1", code: "B-1", status: "approved", currency: "USD", pendingLineCount: 0, ...b }],
    }));
  assert.equal(row(withBatch({ status: "draft" }), "line_L1aaaaaaaa_batch")?.status, "blocked");
  assert.equal(row(withBatch({ status: "cancelled" }), "line_L1aaaaaaaa_batch")?.status, "blocked");
  assert.equal(row(withBatch({ pendingLineCount: 2 }), "line_L1aaaaaaaa_batch")?.status, "blocked");
  assert.equal(row(withBatch({}), "line_L1aaaaaaaa_batch")?.status, "ok");
});

test("line vs batch currency mismatch is blocked; line vs statement mismatch is only a check", () => {
  const r = explainPayoutBlockers(base({
    lines: [{ ...base().lines[0], payoutBatchId: "b1", currency: "IDR" }],
    batches: [{ id: "b1", code: "B-1", status: "approved", currency: "USD", pendingLineCount: 0 }],
    ownerPayoutMethods: [{ id: "m1", currency: "IDR" }],
  }));
  assert.equal(row(r, "line_L1aaaaaaaa_batchccy")?.status, "blocked");
  assert.equal(row(r, "line_L1aaaaaaaa_stmtccy")?.status, "check");
  assert.equal(row(r, "line_L1aaaaaaaa_stmtccy")?.enforced, false);
});

test("missing payout method is a 'check', not a block, and points at the owner when none on file", () => {
  const r = explainPayoutBlockers(base({
    lines: [{ ...base().lines[0], payoutMethodId: null }],
    ownerPayoutMethods: [],
  }));
  const m = row(r, "line_L1aaaaaaaa_method")!;
  assert.equal(m.status, "check");
  assert.equal(m.enforced, false);
  assert.equal(m.fix?.href, "/dashboard/owners/o1");
  assert.equal(r.verdict, "review");
});

test("non-positive net is a check; open period is a check", () => {
  const r = explainPayoutBlockers(base({
    statement: { ...base().statement, netPayoutMinor: -500 },
    period: { label: "Nov 2026", status: "open" },
  }));
  assert.equal(row(r, "net")?.status, "check");
  assert.equal(row(r, "period")?.status, "check");
});

test("future scheduled date is informational", () => {
  const r = explainPayoutBlockers(base({ lines: [{ ...base().lines[0], scheduledFor: "2027-01-05" }] }));
  assert.equal(row(r, "line_L1aaaaaaaa_sched")?.status, "info");
});

test("fully settled statement reports paid", () => {
  const r = explainPayoutBlockers(base({
    statement: { ...base().statement, status: "paid" },
    lines: [{ ...base().lines[0], status: "paid" }],
  }));
  assert.equal(r.verdict, "paid");
});
