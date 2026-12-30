import "server-only";

import { after } from "next/server";

/** Work nobody waits for: it runs once the answer is sent. A failure is logged, a job catches up. */
export function later(work: () => Promise<unknown>): void {
  const run = () => work().catch((e) => console.warn("[later] failed", e));
  try {
    after(run);
  } catch {
    // Outside a request, for example in a job.
    void run();
  }
}
