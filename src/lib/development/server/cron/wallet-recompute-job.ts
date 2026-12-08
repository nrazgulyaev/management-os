import "server-only";

import { getDb } from "@/lib/db/client";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { recomputeWallets } from "@/lib/development/server/capital-account/capital-account-recompute";

/**
 * Wallet / capital-account recompute (daily 03:05 Makassar).
 *
 * Rebuilds every wallet from its source ledgers (capital-account-recompute):
 * legacy available / hold / lifetime totals from wallet_transactions, bucket
 * balances from wallet_movements, residual-inventory value on ONE wallet per
 * investor (the old job credited each of an investor's wallets with the full
 * claim), and the unified economic balance. Row-locked per wallet; heals and
 * reports drift. Idempotent.
 */
export async function runDevOsWalletRecompute(
  handle: JobRunHandle,
): Promise<JobOutcome> {
  const db = getDb();
  if (!db) {
    return {
      status: "failed",
      summary: "Database is not configured.",
      metrics: { recomputed: 0 },
      error: "DB unavailable",
    };
  }
  const res = await recomputeWallets(db);
  for (const e of res.errors.slice(0, 20)) await handle.event("error", e);
  return {
    status: res.failed === 0 ? "success" : "partial_success",
    summary: `Recomputed ${res.recomputed} wallet(s)${res.healed ? `, healed drift on ${res.healed}` : ""}${res.failed ? `, ${res.failed} failed` : ""}.`,
    metrics: { recomputed: res.recomputed, healed: res.healed, failed: res.failed },
  };
}
