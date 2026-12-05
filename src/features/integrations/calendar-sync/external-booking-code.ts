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

export function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  const message = err instanceof Error ? err.message : String(err);
  return (
    code === "23505" ||
    message.includes("23505") ||
    /duplicate key value/i.test(message)
  );
}
