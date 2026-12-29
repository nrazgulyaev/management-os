/**
 * Pure helpers for the guest journey rule engine (Prompt 102).
 * No DB / no `server-only` import — every function is unit-testable.
 *
 * The engine is deterministic: a `(booking, rule)` pair maps to a
 * single `(scheduled_for, anchor_kind)` tuple, idempotent on re-run.
 */

export type JourneyStage =
  | "pre_arrival"
  | "arrival_day"
  | "in_stay"
  | "pre_checkout"
  | "checkout_day"
  | "post_stay";

export type TriggerAnchor =
  | "booking_created"
  | "check_in"
  | "check_out"
  | "stay_token_issued"
  | "guest_arrived"
  | "guest_checked_out"
  | "booking_cancelled"
  | "cleaning_done"
  | "review_received";

export type JourneyRulePriority = "low" | "normal" | "high" | "urgent";
export type JourneyRuleStatus = "draft" | "active" | "paused" | "archived";

export interface RuleShape {
  id: string;
  ruleKey: string;
  journeyStage: JourneyStage;
  triggerAnchor: TriggerAnchor;
  offsetMinutes: number;
  status: JourneyRuleStatus;
  villaId: string | null;
  projectId: string | null;
  appliesToChannel: string | null;
  channel: string;
  templateKey: string | null;
  suggestionType: string | null;
  serviceId: string | null;
  priority: JourneyRulePriority;
}

export interface BookingContext {
  id: string;
  villaId: string;
  projectId: string | null;
  channelKey: string | null;
  /** ISO date — YYYY-MM-DD. Half-open booking window. */
  checkIn: string;
  checkOut: string;
  status: string;
  /** Optional check-in / check-out time defaults — UTC, 24h. */
  defaultCheckInHourUtc?: number;
  defaultCheckOutHourUtc?: number;
  bookingCreatedAt?: Date | null;
  stayTokenIssuedAt?: Date | null;
  guestArrivedAt?: Date | null;
  guestCheckedOutAt?: Date | null;
}

/**
 * Pure: pick the anchor `Date` for a rule trigger.
 * Returns `null` when the booking does not yet have the timestamp the
 * anchor needs (e.g. `guest_arrived` while the guest has not arrived).
 *
 * Date anchors (check_in / check_out) default to 14:00Z and 11:00Z UTC
 * respectively when the booking does not provide explicit hours —
 * matching the typical Bali check-in window without overcomplicating
 * the model.
 */
export function resolveAnchorDate(
  booking: BookingContext,
  triggerAnchor: TriggerAnchor,
): Date | null {
  switch (triggerAnchor) {
    case "booking_created":
      return booking.bookingCreatedAt ?? null;
    case "check_in":
      return parseAnchorDate(
        booking.checkIn,
        booking.defaultCheckInHourUtc ?? 14,
      );
    case "check_out":
      return parseAnchorDate(
        booking.checkOut,
        booking.defaultCheckOutHourUtc ?? 11,
      );
    case "stay_token_issued":
      return booking.stayTokenIssuedAt ?? null;
    case "guest_arrived":
      return booking.guestArrivedAt ?? null;
    case "guest_checked_out":
      return booking.guestCheckedOutAt ?? null;
    // Only automations (below) act on these.
    default:
      return null;
  }
}

function parseAnchorDate(isoDate: string, hourUtc: number): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const hh = String(Math.max(0, Math.min(23, hourUtc))).padStart(2, "0");
  const d = new Date(`${isoDate}T${hh}:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Pure: schedule offset is in minutes (negative = before, positive =
 * after). Returns null if the anchor is null.
 */
export function calculateScheduledFor(
  anchorDate: Date | null,
  offsetMinutes: number,
): Date | null {
  if (!anchorDate) return null;
  const ms = anchorDate.getTime() + offsetMinutes * 60_000;
  return new Date(ms);
}

/**
 * Pure: does this rule apply to this booking?
 * Cascade: paused / archived rules are skipped; villa / project /
 * channel scopes are applied if the rule sets them.
 */
export function ruleAppliesToBooking(
  rule: RuleShape,
  booking: BookingContext,
): boolean {
  if (rule.status !== "active") return false;
  if (rule.villaId && rule.villaId !== booking.villaId) return false;
  if (
    rule.projectId &&
    booking.projectId &&
    rule.projectId !== booking.projectId
  ) {
    return false;
  }
  if (rule.appliesToChannel && rule.appliesToChannel !== "any") {
    if (!booking.channelKey) return false;
    if (rule.appliesToChannel !== booking.channelKey) return false;
  }
  return true;
}

/**
 * Pure: should we skip this rule for this booking right now?
 * Returns the skip reason as a short string, or null when we should
 * proceed.
 */
export function shouldSkipRule(
  rule: RuleShape,
  booking: BookingContext,
  scheduledFor: Date | null,
  now: Date,
  opts?: { graceWindowMinutes?: number },
): string | null {
  if (rule.status !== "active") return "rule_not_active";
  if (booking.status === "cancelled") return "booking_cancelled";
  if (booking.status === "no_show") return "booking_no_show";
  if (!scheduledFor) return "anchor_unresolvable";
  // We allow a small grace window so "the cron ran 2 minutes after
  // the anchor" still fires the rule rather than skipping it as
  // expired.
  const grace = (opts?.graceWindowMinutes ?? 30) * 60_000;
  // post-stay rules are still valid up to 14 days after their
  // scheduled time; everyone else uses the grace window.
  const horizon =
    rule.journeyStage === "post_stay" ? 14 * 24 * 60 * 60 * 1000 : grace * 24;
  if (scheduledFor.getTime() < now.getTime() - horizon) {
    return "scheduled_window_expired";
  }
  return null;
}

/**
 * Pure: deterministic dedupe key for a `(booking, rule)` run. Used as
 * the unique anchor on `notification_queue.dedupe_key` and as the
 * idempotency key on the journey-run row.
 */
export function buildJourneyRunKey(
  bookingId: string,
  ruleId: string,
): string {
  return `journey:${bookingId}:${ruleId}`;
}

/**
 * Pure: notification dedupe key shape — separate function so tests
 * can pin the exact format. Append a date stamp so reminder rules
 * can fire on different days without colliding with each other.
 */
export function buildNotificationDedupeKey(
  bookingId: string,
  ruleId: string,
  scheduledFor: Date | null,
): string {
  const base = buildJourneyRunKey(bookingId, ruleId);
  if (!scheduledFor) return base;
  const iso =
    scheduledFor instanceof Date && !Number.isNaN(scheduledFor.getTime())
      ? scheduledFor.toISOString().slice(0, 10)
      : "";
  return iso ? `${base}:${iso}` : base;
}

// ---------------------------------------------------------------------------
// Automations: event -> condition -> delay -> action. Times are Bali time.
// The preview and the runner both decide with these functions.
// ---------------------------------------------------------------------------

export const AUTOMATION_EVENTS = [
  "booking_created",
  "booking_cancelled",
  "check_in",
  "check_out",
  "guest_arrived",
  "guest_checked_out",
  "cleaning_done",
  "review_received",
] as const;
export type AutomationEvent = (typeof AUTOMATION_EVENTS)[number];

export const EVENT_LABEL: Record<AutomationEvent, string> = {
  booking_created: "Booking made",
  booking_cancelled: "Booking cancelled",
  check_in: "Check-in time",
  check_out: "Check-out time",
  guest_arrived: "Guest checked in by your team or self check-in",
  guest_checked_out: "Guest marked as checked out",
  cleaning_done: "Cleaning after the stay marked done",
  review_received: "Review received",
};

/** Events known in advance from the stay dates; only these can be acted on beforehand. */
export const isDatedEvent = (e: AutomationEvent): boolean => e === "check_in" || e === "check_out";

export type ActionType = "send_message" | "create_task" | "notify_team";

export type Delay =
  | { kind: "offset"; minutes: number }
  /** At a clock time, a number of days before (negative) or after the day of the event. */
  | { kind: "clock"; days: number; time: string };

export interface Conditions {
  villaIds?: string[];
  channels?: string[];
  minNights?: number;
  maxNights?: number;
  guest?: "new" | "returning" | "vip";
  languages?: string[];
}

export interface ActionConfig {
  text?: string;
  templateId?: string;
  /** The message asks for this time: it is not sent once the time is known, and the answer is read. */
  asks?: "arrival" | "departure";
  title?: string;
  body?: string;
  category?: string;
  priority?: "low" | "normal" | "high" | "urgent";
  assigneeId?: string | null;
}

/** Stored facts of one booking. Times of day are "HH:MM"; null = nobody has stored it. */
export interface BookingFacts {
  id: string;
  code: string;
  status: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  villaId: string;
  villaName: string;
  villaCoordinates: unknown;
  checkInTime: string | null;
  checkOutTime: string | null;
  channelKey: string | null;
  guestId: string | null;
  guestName: string | null;
  language: string | null;
  vip: boolean;
  returning: boolean;
  createdAt: Date;
  cancelledAt: Date | null;
  arrivedAt: Date | null;
  leftAt: Date | null;
  cleanedAt: Date | null;
  reviewAt: Date | null;
  threadId: string | null;
}

export const DEFAULT_CHECK_IN = "14:00";
export const DEFAULT_CHECK_OUT = "11:00";

const BALI_MS = 8 * 3_600_000;
const baliDay = (d: Date) => new Date(d.getTime() + BALI_MS).toISOString().slice(0, 10);
export const baliInstant = (date: string, time: string): Date => new Date(`${date}T${time}:00+08:00`);
const shiftDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export function eventAt(event: AutomationEvent, b: BookingFacts): Date | null {
  if (event === "booking_cancelled") {
    // A stay that was already over is not news to anybody.
    return b.status === "cancelled" && b.cancelledAt && b.checkOut >= baliDay(b.cancelledAt) ? b.cancelledAt : null;
  }
  if (!["confirmed", "checked_in", "checked_out"].includes(b.status)) return null;
  switch (event) {
    case "booking_created":
      // Old stays brought in by an import are not new bookings.
      return b.checkOut >= baliDay(b.createdAt) ? b.createdAt : null;
    case "check_in":
      return baliInstant(b.checkIn, b.checkInTime ?? DEFAULT_CHECK_IN);
    case "check_out":
      return baliInstant(b.checkOut, b.checkOutTime ?? DEFAULT_CHECK_OUT);
    case "guest_arrived":
      // A self check-in approved days ahead is not an arrival yet.
      if (!b.arrivedAt) return null;
      return baliDay(b.arrivedAt) < b.checkIn ? baliInstant(b.checkIn, b.checkInTime ?? DEFAULT_CHECK_IN) : b.arrivedAt;
    case "guest_checked_out":
      return b.leftAt;
    case "cleaning_done":
      return b.cleanedAt;
    case "review_received":
      return b.reviewAt;
  }
}

export function dueAt(event: AutomationEvent, delay: Delay, at: Date, b: BookingFacts): Date {
  let due = delay.kind === "offset" ? new Date(at.getTime() + delay.minutes * 60_000) : baliInstant(shiftDays(baliDay(at), delay.days), delay.time);
  // "At 09:00 the same day" cannot mean before the thing happened.
  if (!isDatedEvent(event) && due < at) due = at;
  // Booked after the planned time, before the event itself: act as soon as the booking exists.
  if (due < b.createdAt && b.createdAt < at) due = b.createdAt;
  return due;
}

export function matchesConditions(c: Conditions, b: BookingFacts): boolean {
  if (c.villaIds?.length && !c.villaIds.includes(b.villaId)) return false;
  if (c.channels?.length && !(b.channelKey && c.channels.includes(b.channelKey))) return false;
  if (c.minNights && b.nights < c.minNights) return false;
  if (c.maxNights && b.nights > c.maxNights) return false;
  if (c.guest === "vip" && !b.vip) return false;
  if (c.guest === "returning" && !b.returning) return false;
  if (c.guest === "new" && b.returning) return false;
  if (c.languages?.length && !(b.language && c.languages.includes(b.language))) return false;
  return true;
}

/** How late an action may still happen. */
export const GRACE_HOURS: Record<ActionType, number> = { send_message: 3, notify_team: 12, create_task: 24 };
export const isTooLate = (action: ActionType, due: Date, now: Date): boolean => now.getTime() - due.getTime() > GRACE_HOURS[action] * 3_600_000;

export const PLACEHOLDERS = {
  guest_name: "Guest's full name",
  guest_first_name: "Guest's first name",
  villa_name: "Villa name",
  check_in_date: "Arrival date",
  check_out_date: "Departure date",
  check_in_time: "Check-in time",
  check_out_time: "Check-out time",
  nights: "Number of nights",
  booking_code: "Booking code",
  map_link: "Map link to the villa",
} as const;
export type Placeholder = keyof typeof PLACEHOLDERS;

const niceDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export function placeholderValues(b: BookingFacts, mapLink: string | null): Record<Placeholder, string | null> {
  const name = b.guestName?.trim() || null;
  return {
    guest_name: name,
    guest_first_name: name?.split(/\s+/)[0] ?? null,
    villa_name: b.villaName || null,
    check_in_date: niceDate(b.checkIn),
    check_out_date: niceDate(b.checkOut),
    check_in_time: b.checkInTime,
    check_out_time: b.checkOutTime,
    nights: String(b.nights),
    booking_code: b.code,
    map_link: mapLink,
  };
}

const HOLE = /\{\{?\s*([A-Za-z0-9_]+)\s*\}?\}/g;

export const unknownPlaceholders = (text: string): string[] =>
  [...new Set([...text.matchAll(HOLE)].map((m) => m[1]).filter((k) => !(k in PLACEHOLDERS)))];

/** All or nothing: a message with a hole in it is never produced. */
export function renderText(template: string, values: Partial<Record<string, string | null>>): { ok: true; text: string } | { ok: false; reason: string } {
  const missing = new Set<string>();
  const text = template.replace(HOLE, (_m, key: string) => {
    const v = values[key];
    if (!v) missing.add(key in PLACEHOLDERS ? PLACEHOLDERS[key as Placeholder].toLowerCase() : `{${key}} (unknown)`);
    return v ?? "";
  });
  if (missing.size) return { ok: false, reason: `Not filled in for this booking: ${[...missing].join(", ")}.` };
  return text.trim() ? { ok: true, text: text.trim() } : { ok: false, reason: "The text is empty." };
}

/** Codes and passwords never go out by themselves. */
export const givesAccess = (text: string): boolean =>
  /password|pass ?code|\bpin\b|(door|gate|lock|key ?box|lock ?box|safe|alarm|entry|access)\s*(code|number|combination)|code\s+(for|of|to)\s+(the\s+)?(door|gate|lock|safe|key ?box)|kata sandi|kode\s+(pintu|gerbang|kunci|akses)|парол|код\S*\s+(от\s+|для\s+)?(двер|ворот|замк|сейф|доступ)/i.test(text);

export function describeDelay(event: AutomationEvent, delay: Delay): string {
  if (delay.kind === "clock") {
    const day = delay.days === 0 ? "the same day" : `${Math.abs(delay.days)} day${Math.abs(delay.days) === 1 ? "" : "s"} ${delay.days < 0 ? "before" : "after"}`;
    return `${day} at ${delay.time}`;
  }
  const m = Math.abs(delay.minutes);
  if (m === 0) return "right away";
  const [n, unit] = m % 1440 === 0 ? [m / 1440, "day"] : m % 60 === 0 ? [m / 60, "hour"] : [m, "minute"];
  return `${n} ${unit}${n === 1 ? "" : "s"} ${delay.minutes < 0 ? "before" : "after"}`;
}
