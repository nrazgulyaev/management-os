/**
 * Stage 6 — unpaid ⇒ the whole company is closed.
 *
 * Access is DERIVED from the subscription dates on every request (no cron
 * needed, no PSP needed): when the paid-through date (trial end or current
 * period end) passes, the company gets GRACE_DAYS of grace with a warning
 * banner, then everything — staff apps and client portals — is locked until
 * a platform operator records a payment (or extends the trial / marks comp).
 *
 * Pure: unit-tested, no I/O.
 */

export const GRACE_DAYS = 7;
const DAY_MS = 86_400_000;

export type BillingAccessState = "ok" | "grace" | "locked";

export interface BillingSubscriptionInput {
  status: string;
  isInternalComp: boolean;
  trialEndsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  gracePeriodEndsAt: Date | null;
}

export interface BillingAccess {
  state: BillingAccessState;
  /** When the paid/trial period ended (null while ok with no end). */
  paidThrough: Date | null;
  /** When access closes / closed (null when not applicable). */
  lockAt: Date | null;
  reason:
    | "comp"
    | "paid"
    | "trial"
    | "trial_expired"
    | "period_expired"
    | "no_plan"
    | "suspended"
    | "cancelled";
}

function windowed(
  end: Date,
  now: Date,
  okReason: BillingAccess["reason"],
  expiredReason: BillingAccess["reason"],
  explicitLockAt?: Date | null,
): BillingAccess {
  const lockAt = explicitLockAt ?? new Date(end.getTime() + GRACE_DAYS * DAY_MS);
  if (now < end) return { state: "ok", paidThrough: end, lockAt, reason: okReason };
  if (now < lockAt) return { state: "grace", paidThrough: end, lockAt, reason: expiredReason };
  return { state: "locked", paidThrough: end, lockAt, reason: expiredReason };
}

export function deriveBillingAccess(
  sub: BillingSubscriptionInput | null,
  orgCreatedAt: Date,
  now: Date = new Date(),
): BillingAccess {
  // No subscription at all: a week to get a plan assigned, then closed.
  if (!sub) return windowed(orgCreatedAt, now, "no_plan", "no_plan", new Date(orgCreatedAt.getTime() + GRACE_DAYS * DAY_MS));
  if (sub.isInternalComp) return { state: "ok", paidThrough: null, lockAt: null, reason: "comp" };

  switch (sub.status) {
    case "trial":
      return sub.trialEndsAt
        ? windowed(sub.trialEndsAt, now, "trial", "trial_expired")
        : { state: "ok", paidThrough: null, lockAt: null, reason: "trial" };
    case "active":
    case "cancelling":
      return sub.currentPeriodEndsAt
        ? windowed(sub.currentPeriodEndsAt, now, "paid", "period_expired")
        : { state: "ok", paidThrough: null, lockAt: null, reason: "paid" };
    case "grace": {
      const end = sub.currentPeriodEndsAt ?? sub.trialEndsAt ?? now;
      return windowed(end, now, "paid", "period_expired", sub.gracePeriodEndsAt);
    }
    case "suspended":
      return { state: "locked", paidThrough: sub.currentPeriodEndsAt, lockAt: null, reason: "suspended" };
    default:
      // cancelled / archived / purged
      return { state: "locked", paidThrough: sub.currentPeriodEndsAt, lockAt: null, reason: "cancelled" };
  }
}

/** Months → paid-through date, counted from the later of now / current end. */
export function paidThroughAfterPayment(
  currentEnd: Date | null,
  months: number,
  now: Date = new Date(),
): Date {
  const base = currentEnd && currentEnd > now ? new Date(currentEnd) : new Date(now);
  const d = new Date(base);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  // Clamp: Jan 31 + 1 month = Feb 28/29, not Mar 3.
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}
