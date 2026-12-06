import { createHash } from "node:crypto";

/**
 * PROD-5 — booking code for a booking materialised from an imported
 * calendar event.
 *
 * It used to be `EXT-${externalUid.slice(0, 16)}`. OTA uids often share a
 * long prefix (`airbnb-demo-uid-001` / `-002`), so the second event of a feed
 * produced the same code, hit `bookings.booking_code UNIQUE` and crashed the
 * Calendar events page. The code is now derived from the full uid scoped to
 * the feed — stable (re-materialising gives the same code) and collision-free
 * in practice (48 bits).
 */
export function externalBookingCode(
  feedId: string,
  externalUid: string,
): string {
  const digest = createHash("sha256")
    .update(`${feedId}:${externalUid}`)
    .digest("hex");
  return `EXT-${digest.slice(0, 12).toUpperCase()}`;
}

// Walks drizzle's DrizzleQueryError → postgres-js cause chain (the wrapper
// itself has no `code` and its message is "Failed query: …").
export { isUniqueViolation } from "@/lib/db/errors";
