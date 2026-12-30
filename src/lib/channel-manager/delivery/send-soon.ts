import "server-only";

import { after } from "next/server";
import { logger } from "@/lib/observability/logger";
import { safeErrorText } from "./transport";

/**
 * Nights of these villas may have changed: tell the platforms as soon as this
 * request has been answered, not when the next job comes round. The job stays
 * the safety net; it finds whatever this could not send.
 */
export function sendSoon(villaIds: string[]): void {
  try {
    after(async () => {
      try {
        // Loaded late: the dispatcher itself reads occupancy, which calls this.
        const { dispatchDue } = await import("./dispatcher");
        await dispatchDue({ until: Date.now() + 15_000, villaIds });
      } catch (err) {
        logger.error("nights not sent at once", { area: "channel.outbox", error: safeErrorText(err) });
      }
    });
  } catch {
    // Not inside a request (jobs, scripts): the job sends it.
  }
}
