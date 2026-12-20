import "server-only";

import { runMarketSignalSnapshot } from "@/lib/market-signal/server/market-signal";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";

/**
 * Daily external market-signal snapshot (benchmark #14). No-ops (status
 * "skipped") when MARKET_MAP_MCP_URL is unset. Global — not per-org.
 */
export async function runDevOsMarketSignalSnapshot(handle: JobRunHandle): Promise<JobOutcome> {
  const r = await runMarketSignalSnapshot();
  if (r.errors.length > 0) await handle.event("warning", "market_signal_errors", { errors: r.errors.slice(0, 10) });
  return {
    status: r.status,
    summary: r.summary,
    metrics: { areasStored: r.areasStored, metricsStored: r.metricsStored, errors: r.errors.length },
    ...(r.status === "failed" ? { error: r.summary } : {}),
  };
}
