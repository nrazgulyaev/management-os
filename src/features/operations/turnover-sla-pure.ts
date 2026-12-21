/**
 * Turnover SLA — PURE deterministic evaluation (no I/O).
 *
 * Input: today's checkout->next-check-in turnovers + the org turnover policy
 * (org_turnover_policy: house checkout/check-in clock + minimum cleaning
 * window). Bookings carry DATE only, so deadlines are the HOUSE clock, not a
 * per-guest fact. All clocks are Asia/Makassar (UTC+8, no DST).
 *
 * Deadlines for a turnover on local date D with a same-day arrival:
 *   checkinAt   = D checkinTime                       (hard deadline)
 *   latestStart = checkinAt - minTurnoverMinutes       (must start by then)
 *   inspectBy   = checkinAt - INSPECT_BUFFER_MIN       (inspection must be done)
 * Without a same-day arrival there is no hard deadline until the end of the
 * local day, so only "not finished by end of day" / "stale past-date" fire.
 */

export const MAKASSAR_OFFSET_HOURS = 8;
/**
 * Default: inspection should be finished this long before the guest arrives.
 * Orgs with enough completed inspections pass their own measured buffer
 * (inspectBufferMinutes in inspection-pure.ts) instead of this constant.
 */
export const INSPECT_BUFFER_MIN = 60;

export type TurnoverSlaStatus = "todo" | "in-progress" | "inspection" | "done";

export type TurnoverSlaState =
  | "past_checkin" // arrival time passed, villa not done (critical)
  | "not_started" // should already have started to meet check-in
  | "inspection_pending" // cleaned but not inspected close to check-in
  | "failed_inspection" // inspected and failed; needs a re-clean + re-inspection
  | "at_risk" // in progress, little time left
  | "stale_unfinished"; // an earlier day's turnover never completed

export interface TurnoverSlaInput {
  turnoverId: string;
  villaId: string;
  villaCode: string;
  /** Local date of the checkout, YYYY-MM-DD. */
  turnoverDate: string;
  status: TurnoverSlaStatus;
  startedAt: Date | null;
  sameDayArrival: boolean;
  /** Wave 10: last completed inspection of this turnover (null = never inspected). */
  inspectedAt?: Date | null;
  inspectionResult?: "passed" | "failed" | null;
}

export interface TurnoverPolicyClock {
  checkoutTime: string;
  checkinTime: string;
  minTurnoverMinutes: number;
}

export interface TurnoverSlaFlag {
  turnoverId: string;
  villaId: string;
  villaCode: string;
  turnoverDate: string;
  state: TurnoverSlaState;
  severity: "critical" | "high" | "medium";
  title: string;
  detail: string;
  /** Changes when the issue materially changes (state + board status). */
  fingerprint: string;
  sameDayArrival: boolean;
  /** Minutes since the deadline passed (>=0), 0 when still ahead. */
  overdueMinutes: number;
}

/** Local (Makassar) calendar date of an instant, YYYY-MM-DD. */
export function localDate(now: Date): string {
  return new Date(now.getTime() + MAKASSAR_OFFSET_HOURS * 3_600_000).toISOString().slice(0, 10);
}

/** Instant for local date + "HH:MM" on the Makassar clock. */
export function localInstant(date: string, hhmm: string): Date {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h - MAKASSAR_OFFSET_HOURS, mi));
}

function minutes(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / 60_000);
}

export function evaluateTurnoverSla(
  t: TurnoverSlaInput,
  policy: TurnoverPolicyClock,
  now: Date,
  inspectBufferMin: number = INSPECT_BUFFER_MIN,
): TurnoverSlaFlag | null {
  if (t.status === "done") return null;
  const today = localDate(now);
  const base = {
    turnoverId: t.turnoverId,
    villaId: t.villaId,
    villaCode: t.villaCode,
    turnoverDate: t.turnoverDate,
    sameDayArrival: t.sameDayArrival,
  };
  const fp = (state: TurnoverSlaState) => `${state}|${t.status}`;

  if (t.turnoverDate < today) {
    return {
      ...base,
      state: "stale_unfinished",
      severity: "high",
      title: `${t.villaCode} turnover from ${t.turnoverDate} never finished`,
      detail: `Board status is "${t.status}". Close it out or reopen the villa.`,
      fingerprint: fp("stale_unfinished"),
      overdueMinutes: minutes(localInstant(t.turnoverDate, policy.checkinTime), now),
    };
  }
  if (t.turnoverDate > today) return null;

  const checkoutAt = localInstant(t.turnoverDate, policy.checkoutTime);
  const checkinAt = localInstant(t.turnoverDate, policy.checkinTime);
  const latestStart = new Date(checkinAt.getTime() - policy.minTurnoverMinutes * 60_000);
  const inspectBy = new Date(checkinAt.getTime() - inspectBufferMin * 60_000);
  if (now < checkoutAt) return null; // guests may still be in the villa

  if (!t.sameDayArrival) {
    // No hard arrival: only flag when the local day is nearly over and still not done.
    const lateEvening = localInstant(t.turnoverDate, "20:00");
    if (now >= lateEvening) {
      return {
        ...base,
        state: "at_risk",
        severity: "medium",
        title: `${t.villaCode} turnover not finished`,
        detail: `Still "${t.status}" in the evening; the villa may not be ready for tomorrow.`,
        fingerprint: fp("at_risk"),
        overdueMinutes: minutes(lateEvening, now),
      };
    }
    return null;
  }

  if (now >= checkinAt) {
    return {
      ...base,
      state: "past_checkin",
      severity: "critical",
      title: `${t.villaCode} not ready — guest arrival time passed`,
      detail: `Same-day arrival at ${policy.checkinTime}; turnover is still "${t.status}".`,
      fingerprint: fp("past_checkin"),
      overdueMinutes: minutes(checkinAt, now),
    };
  }
  if (t.inspectionResult === "failed" && t.inspectedAt && t.status !== "inspection") {
    // Inspected and sent back: the clock is the re-clean + re-inspection.
    return {
      ...base,
      state: "failed_inspection",
      severity: "high",
      title: `${t.villaCode} failed inspection — re-clean needed`,
      detail: `Failed inspection at ${hhmmLocal(t.inspectedAt)}; arrival at ${policy.checkinTime}. Fix the failed items and re-inspect.`,
      fingerprint: fp("failed_inspection"),
      overdueMinutes: Math.max(0, minutes(inspectBy, now)),
    };
  }
  if (t.status === "todo" && !t.startedAt && now >= latestStart) {
    return {
      ...base,
      state: "not_started",
      severity: "high",
      title: `${t.villaCode} turnover not started`,
      detail: `Same-day arrival at ${policy.checkinTime}; cleaning needs ${policy.minTurnoverMinutes} min and should have started by ${hhmmLocal(latestStart)}.`,
      fingerprint: fp("not_started"),
      overdueMinutes: minutes(latestStart, now),
    };
  }
  if (t.status === "inspection" && now >= inspectBy) {
    return {
      ...base,
      state: "inspection_pending",
      severity: "high",
      title: `${t.villaCode} awaiting inspection`,
      detail: `Cleaned but not inspected; guest arrives ${policy.checkinTime}.`,
      fingerprint: fp("inspection_pending"),
      overdueMinutes: minutes(inspectBy, now),
    };
  }
  if (t.status === "in-progress" && now >= inspectBy) {
    return {
      ...base,
      state: "at_risk",
      severity: "medium",
      title: `${t.villaCode} turnover at risk`,
      detail: `Still cleaning less than ${inspectBufferMin} min before the ${policy.checkinTime} arrival; inspection not reached.`,
      fingerprint: fp("at_risk"),
      overdueMinutes: minutes(inspectBy, now),
    };
  }
  return null;
}

function hhmmLocal(d: Date): string {
  return new Date(d.getTime() + MAKASSAR_OFFSET_HOURS * 3_600_000).toISOString().slice(11, 16);
}

export function evaluateAll(
  list: TurnoverSlaInput[],
  policy: TurnoverPolicyClock,
  now: Date,
  inspectBufferMin: number = INSPECT_BUFFER_MIN,
): TurnoverSlaFlag[] {
  return list
    .map((t) => evaluateTurnoverSla(t, policy, now, inspectBufferMin))
    .filter((f): f is TurnoverSlaFlag => f !== null);
}

/** Stable notification key: one alert per villa-day per state. */
export function slaDedupeKey(f: Pick<TurnoverSlaFlag, "villaId" | "turnoverDate" | "state">): string {
  return `turnover-sla:${f.villaId}:${f.turnoverDate}:${f.state}`;
}
