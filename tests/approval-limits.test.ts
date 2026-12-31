import test from "node:test";
import assert from "node:assert/strict";
import { approvalCovers, canApprove, requiredRoleFor, type ApprovalThresholdRow } from "../src/lib/development/server/procurement/approval-helpers";

const tier = (min: bigint, max: bigint | null, role: string, currency = "USD"): ApprovalThresholdRow => ({
  thresholdType: "purchase_request", amountMinorMin: min, amountMinorMax: max, currency, requiredRole: role, requiredApproverCount: 1, isActive: true,
});
const standard = [
  tier(0n, 50_000n, "auto_approved"), tier(50_000n, 500_000n, "project_manager"),
  tier(500_000n, 2_500_000n, "director"), tier(2_500_000n, null, "investor_approval"),
];
const need = (amountMinor: bigint | null, currency = "USD", fx: number | null = null, thresholds = standard) =>
  requiredRoleFor({ thresholds, type: "purchase_request", amountMinor, currency, fx });

test("limits: each amount asks for its role", () => {
  assert.deepEqual([50_000n, 50_001n, 500_000n, 500_001n, 2_500_000n, 2_500_001n].map((a) => need(a)),
    ["auto_approved", "project_manager", "project_manager", "director", "director", "investor_approval"]);
});

test("limits: rupiah are converted before the limit is read", () => {
  assert.equal(need(8_000_000_00n, "IDR", 16_000), "auto_approved"); // $500
  assert.equal(need(80_000_000_00n, "IDR", 16_000), "project_manager"); // $5,000
  assert.equal(need(480_000_000_00n, "IDR", 16_000), "investor_approval"); // $30,000
});

test("limits: a limit set in rupiah wins over the converted one", () => {
  const own = [...standard, tier(0n, null, "finance_manager", "IDR")];
  assert.equal(need(1n, "IDR", 16_000, own), "finance_manager");
});

test("limits: nothing is waved through when the amount or the rate is missing", () => {
  assert.equal(need(null), "director");
  assert.equal(need(1n, "IDR", null), "investor_approval");
  assert.equal(need(100n, "USD", null, []), "director");
});

test("limits: a reduction counts by its size", () => {
  assert.equal(need(-600_000n), "director");
});

test("limits: the administrator may approve everything, others only up to their role", () => {
  for (const r of ["auto_approved", "project_manager", "director", "investor_approval", "reserved_matter"]) assert.ok(canApprove(["super_admin"], r), r);
  assert.ok(canApprove(["housekeeper"], "auto_approved"));
  assert.ok(!canApprove(["operations_manager"], "project_manager"));
  assert.ok(canApprove(["finance_manager"], "project_manager"));
  assert.ok(!canApprove(["finance_manager"], "director"));
  assert.ok(!canApprove(["director"], "investor_approval"));
  assert.ok(!canApprove([], "director"));
  assert.ok(!canApprove(["super_admin"], "unheard_of"));
});

test("limits: an approval covers a smaller amount, not a larger one", () => {
  assert.ok(approvalCovers("director", "project_manager"));
  assert.ok(!approvalCovers("auto_approved", "director"));
});
