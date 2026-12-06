import { notFound } from "next/navigation";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * Dynamic `[id]` segments are uuids. A non-uuid (a mistyped link, or a
 * sibling path like /bookings/calendar/edit matched as [id]) used to reach
 * Postgres as `'calendar'::uuid`, throw 22P02 and render the error boundary.
 * Call this first so it is a clean 404 instead.
 */
export function notFoundUnlessUuid(id: string): void {
  if (!isUuid(id)) notFound();
}
