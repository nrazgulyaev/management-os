/**
 * Stage 7.C — Pure lifecycle FSM helpers (no server-only).
 *
 * Split out so tests can import the transition table without pulling in
 * the database client. The server-only module re-exports these.
 */

export type SubscriptionStatus =
  | "trial"
  | "active"
  | "grace"
  | "suspended"
  | "cancelling"
  | "cancelled"
  | "archived"
  | "purged";

export type LifecycleEventType =
  | "trial_started"
  | "trial_warned"
  | "activated"
  | "renewed"
  | "payment_failed"
  | "entered_grace"
  | "left_grace"
  | "suspended"
  | "cancellation_requested"
  | "cancelled"
  | "archived"
  | "purged"
  | "reactivated"
  | "plan_changed"
  | "comp_granted"
  | "comp_revoked";

export type ActorKind =
  | "system"
  | "cron"
  | "admin"
  | "self_service"
  | "stripe_webhook";

export const TRANSITIONS: Record<SubscriptionStatus, SubscriptionStatus[]> = {
  trial: ["active", "grace", "cancelling"],
  active: ["grace", "cancelling", "active"], // self-loop for renewal
  grace: ["active", "suspended", "cancelling"],
  suspended: ["active", "archived"],
  cancelling: ["active", "cancelled"],
  cancelled: ["archived"],
  archived: ["active", "purged"],
  purged: [],
};

export function canTransition(
  from: SubscriptionStatus,
  to: SubscriptionStatus,
): boolean {
  if (from === to && from === "active") return true; // renewal is a self-loop
  return TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Stripe subscription `status` → our internal `SubscriptionStatus`.
 *
 * Used by the reconciliation cron (`stripe-event-poller-job`) to map the
 * live Stripe status onto our FSM. Returns `null` for Stripe statuses that
 * have no settled internal equivalent yet (`incomplete*`) so the caller
 * leaves the row untouched rather than forcing an illegal transition.
 *
 *   active                → active
 *   trialing              → trial
 *   past_due | unpaid     → grace   (renewal/charge problem; FSM grace)
 *   canceled              → cancelled
 *   paused                → suspended
 *   incomplete*           → null    (no equivalent; leave alone)
 */
export function mapStripeStatus(
  stripeStatus: string,
): SubscriptionStatus | null {
  switch (stripeStatus) {
    case "active":
      return "active";
    case "trialing":
      return "trial";
    case "past_due":
    case "unpaid":
      return "grace";
    case "canceled":
      return "cancelled";
    case "paused":
      return "suspended";
    case "incomplete":
    case "incomplete_expired":
    default:
      return null;
  }
}

/**
 * Lifecycle event type to record for a given target status during
 * reconciliation. Kept here (pure) so it stays in lockstep with the FSM.
 */
export function reconcileEventTypeForStatus(
  to: SubscriptionStatus,
): LifecycleEventType {
  switch (to) {
    case "active":
      return "activated";
    case "trial":
      return "trial_started";
    case "grace":
      return "entered_grace";
    case "cancelled":
      return "cancelled";
    case "cancelling":
      return "cancellation_requested";
    case "suspended":
      return "suspended";
    case "archived":
      return "archived";
    case "purged":
      return "purged";
    default:
      return "plan_changed";
  }
}

// ============================================================================
// Wave 7 — dunning (payment-failed -> reminders -> suspension)
//
// "past due" is the FSM state `grace` + a non-null `past_due_since`. Access is
// derived from `grace_period_ends_at` (see features/billing/access-pure), so
// the suspension deadline is stamped into that column when the payment fails.
// ============================================================================

const DAY_MS = 86_400_000;

/** Days after the first failed payment on which a reminder goes out. */
export const DUNNING_REMINDER_DAYS = [0, 3, 7] as const;

/**
 * Day (since the first failed payment) on which an unpaid subscription is
 * suspended. Suspension reuses the existing `suspended` state, which
 * `deriveBillingAccess` already treats as "locked" — no new lockout.
 * 3 days after the final reminder (day 7) so the customer has a last window.
 */
export const DUNNING_SUSPEND_DAY = 10;

export type PaymentFailedDecision =
  | { action: "ignore"; reason: "comp" | "not_billable_state" }
  | { action: "enter_grace"; pastDueSince: Date; graceEndsAt: Date }
  | { action: "stay_past_due" };

/** invoice.payment_failed → what to do given the current status. */
export function decidePaymentFailed(
  from: SubscriptionStatus,
  isInternalComp: boolean,
  now: Date,
): PaymentFailedDecision {
  if (isInternalComp) return { action: "ignore", reason: "comp" };
  if (from === "grace") return { action: "stay_past_due" }; // keep the ORIGINAL since-date
  if (from === "active" || from === "trial") {
    return {
      action: "enter_grace",
      pastDueSince: now,
      graceEndsAt: new Date(now.getTime() + DUNNING_SUSPEND_DAY * DAY_MS),
    };
  }
  return { action: "ignore", reason: "not_billable_state" };
}

export type PaymentSucceededDecision =
  | { action: "recover"; to: "active"; eventType: LifecycleEventType }
  | { action: "renewed_only" };

/** invoice.paid / invoice.payment_succeeded → recover from grace/suspended. */
export function decidePaymentSucceeded(
  from: SubscriptionStatus,
): PaymentSucceededDecision {
  if (from === "grace") {
    return { action: "recover", to: "active", eventType: "left_grace" };
  }
  if (from === "suspended") {
    return { action: "recover", to: "active", eventType: "reactivated" };
  }
  return { action: "renewed_only" };
}

/**
 * customer.subscription.updated carries Stripe's own status. Only the
 * dunning-relevant mappings move the FSM: past_due/unpaid pushes an
 * active/trial sub into grace, `active` pulls a grace sub back. Everything
 * else is left to the dedicated invoice events.
 */
export function decideSubscriptionStatusSync(
  from: SubscriptionStatus,
  stripeStatus: unknown,
  isInternalComp: boolean,
  now: Date,
): "enter_grace" | "recover" | "none" {
  if (isInternalComp || typeof stripeStatus !== "string") return "none";
  const mapped = mapStripeStatus(stripeStatus);
  if (mapped === "grace" && (from === "active" || from === "trial")) {
    return "enter_grace";
  }
  if (mapped === "active" && from === "grace") return "recover";
  void now;
  return "none";
}

/** subscription.deleted: which states may move to `cancelling`. */
export function canCancelFromStripeDeletion(from: SubscriptionStatus): boolean {
  return from === "active" || from === "trial" || from === "grace";
}

/** Whole days elapsed since the first failed payment (never negative). */
export function dunningDay(pastDueSince: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - pastDueSince.getTime()) / DAY_MS));
}

/**
 * Reminder stage days that are due now and not yet sent. A cron that was
 * down for a few days sends the missed stages once, oldest first.
 */
export function dueReminderDays(
  pastDueSince: Date,
  now: Date,
  alreadySent: readonly number[],
): number[] {
  const day = dunningDay(pastDueSince, now);
  const sent = new Set(alreadySent);
  return DUNNING_REMINDER_DAYS.filter((d) => d <= day && !sent.has(d));
}

/** True when the unpaid subscription must now be suspended. */
export function shouldSuspendForDunning(
  status: SubscriptionStatus,
  isInternalComp: boolean,
  pastDueSince: Date | null,
  now: Date,
): boolean {
  if (isInternalComp || status !== "grace" || !pastDueSince) return false;
  return dunningDay(pastDueSince, now) >= DUNNING_SUSPEND_DAY;
}

/** Copy for one reminder stage. Honest about the deadline. */
export function dunningMessage(
  stageDay: number,
  orgName: string,
  pastDueSince: Date,
): { title: string; body: string; priority: "normal" | "high" | "urgent" } {
  const suspendOn = new Date(pastDueSince.getTime() + DUNNING_SUSPEND_DAY * DAY_MS)
    .toISOString()
    .slice(0, 10);
  if (stageDay >= DUNNING_SUSPEND_DAY) {
    return {
      title: "Subscription suspended",
      body: `${orgName} has been suspended because the subscription payment was not received. Update your payment method and pay the open invoice to restore access.`,
      priority: "urgent",
    };
  }
  if (stageDay === 0) {
    return {
      title: "Payment failed — update your card",
      body: `The latest subscription payment for ${orgName} failed. Update your payment method to avoid interruption. Access is suspended on ${suspendOn} if the invoice stays unpaid.`,
      priority: "high",
    };
  }
  return {
    title: stageDay >= 7 ? "Final notice: subscription payment overdue" : "Reminder: subscription payment overdue",
    body: `The subscription payment for ${orgName} is still unpaid (day ${stageDay}). Access is suspended on ${suspendOn} unless it is paid.`,
    priority: stageDay >= 7 ? "urgent" : "high",
  };
}
