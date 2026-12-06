/**
 * Post-PLAT-1 job_runs check (2026-12-06): `deliver_pending_notifications`
 * failed on every run with 23514 — the claim set notification_queue.status
 * to 'processing', which the table's CHECK (queued/suppressed/sent/failed/
 * cancelled) rejects, so 28 in-app notifications never left the queue.
 * The claim is now a lease on next_attempt_at (no schema change).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("notification claim never writes a status outside the CHECK constraint", () => {
  const s = readFileSync("src/features/notifications/delivery.ts", "utf8");
  assert.doesNotMatch(s, /SET status = 'processing'/);
  assert.match(s, /SET next_attempt_at = \$\{new Date\(now\.getTime\(\) \+ CLAIM_LEASE_MS\)\}/);
  assert.match(s, /AND \(next_attempt_at IS NULL OR next_attempt_at <= \$\{now\}\)/);
  assert.match(s, /FOR UPDATE SKIP LOCKED/);
  const allowed = new Set(["queued", "suppressed", "sent", "failed", "cancelled"]);
  // Every literal status written to the queue row must be allowed.
  for (const m of s.matchAll(/queueUpdate = \{[^}]*status: "([a-z_]+)"/g)) {
    assert.ok(allowed.has(m[1]!), `queue status "${m[1]}" violates notification_queue_status_check`);
  }
});
