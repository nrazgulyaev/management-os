/**
 * W7 — Plan entitlements: pure decision core (no DB, no server-only).
 *
 * One function decides what happens when an org tries to consume a plan
 * limit (create a villa / project / seat). It is deliberately conservative:
 * the ONLY path to "block" is mode=enforce with a known, finite limit on a
 * paying/trial plan that the usage would exceed. Everything uncertain
 * (lookup failure, no subscription row, no limit row, comp/internal plan,
 * platform admin) resolves to "allow". A billing bug must never lock a
 * customer out.
 */

export type EntitlementsMode = "off" | "observe" | "enforce";

/** Limit codes the plan catalogue defines AND this module enforces. */
export const ENFORCED_LIMITS = [
  "limit.villa_count",
  "limit.project_count",
  "limit.user_seats",
] as const;
export type EnforcedLimitCode = (typeof ENFORCED_LIMITS)[number];

/** Defined in the catalogue but metered elsewhere (AI budget system). */
export const NOT_ENFORCED_HERE = ["limit.ai_monthly_usd"] as const;

export const LIMIT_LABELS: Record<
  EnforcedLimitCode,
  { singular: string; plural: string; noun: string }
> = {
  "limit.villa_count": { singular: "villa", plural: "villas", noun: "Villas" },
  "limit.project_count": { singular: "project", plural: "projects", noun: "Projects" },
  "limit.user_seats": { singular: "team seat", plural: "team seats", noun: "Team seats" },
};

export const UPGRADE_PATH = "/dashboard/billing/upgrade";
export const USAGE_PATH = "/dashboard/billing/usage";

/** Default is OBSERVE: unknown / unset / garbage values never enforce. */
export function parseEntitlementsMode(raw: string | null | undefined): EntitlementsMode {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "off" || v === "enforce" || v === "observe") return v;
  return "observe";
}

export type EntitlementReason =
  | "mode_off"
  | "platform_admin"
  | "comp_or_internal"
  | "lookup_failed"
  | "no_subscription"
  | "no_limit_defined"
  | "unlimited"
  | "within_limit"
  | "over_limit";

export type EntitlementDecision = "allow" | "observe_block" | "block";

export interface EntitlementInput {
  mode: EntitlementsMode;
  /** Plan row flagged is_internal (the `internal` plan). */
  isInternalPlan: boolean;
  /** org_subscriptions.is_internal_comp ("Mark as comp"). */
  isInternalComp: boolean;
  isPlatformAdmin: boolean;
  /** True when ANY lookup (subscription, plan, usage count) threw. */
  lookupFailed: boolean;
  /** Org has no org_subscriptions row at all. */
  hasSubscription: boolean;
  /** plan_features row exists and enabled for this limit. */
  limitDefined: boolean;
  /** null = unlimited. Only meaningful when limitDefined. */
  limit: bigint | null;
  current: bigint;
  /** How many units this action would add (bulk create > 1). */
  adding: bigint;
}

export interface EntitlementResult {
  decision: EntitlementDecision;
  reason: EntitlementReason;
}

export function decideEntitlement(i: EntitlementInput): EntitlementResult {
  if (i.mode === "off") return { decision: "allow", reason: "mode_off" };
  if (i.isPlatformAdmin) return { decision: "allow", reason: "platform_admin" };
  if (i.isInternalComp || i.isInternalPlan) {
    return { decision: "allow", reason: "comp_or_internal" };
  }
  if (i.lookupFailed) return { decision: "allow", reason: "lookup_failed" };
  if (!i.hasSubscription) return { decision: "allow", reason: "no_subscription" };
  if (!i.limitDefined) return { decision: "allow", reason: "no_limit_defined" };
  if (i.limit === null) return { decision: "allow", reason: "unlimited" };
  const adding = i.adding > 0n ? i.adding : 1n;
  if (i.current + adding <= i.limit) {
    return { decision: "allow", reason: "within_limit" };
  }
  return {
    decision: i.mode === "enforce" ? "block" : "observe_block",
    reason: "over_limit",
  };
}

export function limitMessage(args: {
  code: EnforcedLimitCode;
  planName: string;
  limit: bigint;
  current: bigint;
}): string {
  const l = LIMIT_LABELS[args.code];
  const noun = args.limit === 1n ? l.singular : l.plural;
  return (
    `Your ${args.planName} plan allows ${args.limit.toString()} ${noun} ` +
    `(you have ${args.current.toString()}). Upgrade in Billing: ${UPGRADE_PATH}`
  );
}

export type UsageLevel = "ok" | "warn" | "full" | "over";

export function usageLevel(current: bigint, limit: bigint | null): UsageLevel {
  if (limit === null) return "ok";
  if (limit <= 0n) return current > 0n ? "over" : "full";
  if (current > limit) return "over";
  if (current === limit) return "full";
  // >= 80% of the limit
  if (current * 100n >= limit * 80n) return "warn";
  return "ok";
}

export function usagePercent(current: bigint, limit: bigint | null): number | null {
  if (limit === null) return null;
  if (limit <= 0n) return current > 0n ? 100 : 0;
  const p = Number((current * 100n) / limit);
  return Math.min(100, p);
}

/** UTC day key used to dedupe observations: one row per org+limit+day. */
export function observationDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}
