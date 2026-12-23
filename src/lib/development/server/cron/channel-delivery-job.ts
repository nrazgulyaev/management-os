import "server-only";

import { runDelivery } from "@/lib/channel-manager/delivery/worker";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";

/** Leaves room to finish the last request before the function's own limit. */
const BUDGET_MS = 40_000;

export async function runChannelDelivery(_handle: JobRunHandle): Promise<JobOutcome> {
  const t = await runDelivery({ budgetMs: BUDGET_MS });
  return {
    status: t.failed > 0 || t.needsPerson > 0 ? "partial_success" : "success",
    summary: `Sent ${t.sent}, observed ${t.observed}, waiting ${t.failed}, for a person ${t.needsPerson}. Bookings ${t.bookings}, double ${t.conflicts}.`,
    metrics: { ...t },
  };
}
