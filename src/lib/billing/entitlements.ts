import "server-only";

/**
 * W7 — Plan entitlements (server side).
 *
 * `checkLimit()` is THE entry point every create action calls. Modes come
 * from env ENTITLEMENTS_MODE = off | observe (default) | enforce.
 *  - observe: never blocks; a would-block is recorded once per
 *    org+limit+day in `entitlement_events` (hits counter bumps).
 *  - enforce: blocks when the plan limit would be exceeded.
 *  - Exempt: comp/internal plans, platform admins. Any lookup error
 *    FAILS OPEN (logged) — a billing bug must never lock a customer out.
 *
 * Usage counts are always scoped to the org passed in; callers get that
 * from requireOrgId(), never from the client.
 */

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { isPlatformAdminEmail } from "@/features/auth/require-super-admin";
import {
  decideEntitlement,
  ENFORCED_LIMITS,
  limitMessage,
  observationDay,
  parseEntitlementsMode,
  type EnforcedLimitCode,
  type EntitlementDecision,
  type EntitlementReason,
  type EntitlementsMode,
} from "./entitlements-pure";

export function getEntitlementsMode(): EntitlementsMode {
  return parseEntitlementsMode(process.env.ENTITLEMENTS_MODE);
}

/** Current usage for one limit, strictly scoped to `organizationId`. */
export async function countUsage(
  organizationId: string,
  code: EnforcedLimitCode,
): Promise<bigint> {
  const db = getDb();
  if (!db) throw new Error("no db");
  let q;
  switch (code) {
    case "limit.villa_count":
      q = sql`SELECT count(*)::bigint AS n FROM villas v
              JOIN projects p ON p.id = v.project_id
              WHERE p.organization_id = ${organizationId}
                AND v.status <> 'archived'`;
      break;
    case "limit.project_count":
      q = sql`SELECT count(*)::bigint AS n FROM projects
              WHERE organization_id = ${organizationId}
                AND status <> 'archived'`;
      break;
    case "limit.user_seats":
      // Staff seats = active/invited internal users (no investor/owner portal
      // logins) + pending staff invitations.
      q = sql`SELECT (
          (SELECT count(*) FROM app_users u
            WHERE u.organization_id = ${organizationId}
              AND u.status IN ('active','invited')
              AND u.investor_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM app_users_owners o WHERE o.app_user_id = u.id))
          +
          (SELECT count(*) FROM team_invitations t
            WHERE t.organization_id = ${organizationId}
              AND t.status = 'pending' AND t.owner_id IS NULL)
        )::bigint AS n`;
      break;
  }
  const rows = rowsOf<{ n: string | number | bigint }>(await db.execute(q));
  return BigInt(rows[0]?.n ?? 0);
}

export interface PlanLimitRow {
  code: EnforcedLimitCode | string;
  /** null = unlimited */
  limit: bigint | null;
}

export interface OrgPlanInfo {
  hasSubscription: boolean;
  planCode: string | null;
  planName: string | null;
  status: string | null;
  isInternalPlan: boolean;
  isInternalComp: boolean;
  limits: Map<string, bigint | null>;
  features: Array<{ flagCode: string; displayName: string; category: string }>;
}

/** Subscription + plan + enabled limit rows for an org. Throws on DB error. */
export async function loadOrgPlanInfo(organizationId: string): Promise<OrgPlanInfo> {
  const db = getDb();
  if (!db) throw new Error("no db");
  const subRows = rowsOf<{
    plan_code: string;
    status: string;
    is_internal_comp: boolean;
    display_name: string | null;
    is_internal: boolean | null;
  }>(
    await db.execute(sql`
      SELECT s.plan_code, s.status, s.is_internal_comp, p.display_name, p.is_internal
      FROM org_subscriptions s
      LEFT JOIN subscription_plans p ON p.plan_code = s.plan_code
      WHERE s.organization_id = ${organizationId}
      ORDER BY s.created_at ASC
      LIMIT 1`),
  );
  const sub = subRows[0];
  if (!sub) {
    return {
      hasSubscription: false,
      planCode: null,
      planName: null,
      status: null,
      isInternalPlan: false,
      isInternalComp: false,
      limits: new Map(),
      features: [],
    };
  }
  const feat = rowsOf<{
    flag_code: string;
    limit_value: string | number | bigint | null;
    display_name: string;
    category: string;
    is_numeric_limit: boolean;
  }>(
    await db.execute(sql`
      SELECT pf.flag_code, pf.limit_value, f.display_name, f.category, f.is_numeric_limit
      FROM plan_features pf
      JOIN feature_flags f ON f.flag_code = pf.flag_code
      WHERE pf.plan_code = ${sub.plan_code} AND pf.is_enabled = true
      ORDER BY f.category, f.display_name`),
  );
  const limits = new Map<string, bigint | null>();
  const features: OrgPlanInfo["features"] = [];
  for (const r of feat) {
    if (r.flag_code.startsWith("limit.")) {
      limits.set(r.flag_code, r.limit_value == null ? null : BigInt(r.limit_value));
    } else {
      features.push({
        flagCode: r.flag_code,
        displayName: r.display_name,
        category: r.category,
      });
    }
  }
  return {
    hasSubscription: true,
    planCode: sub.plan_code,
    planName: sub.display_name ?? sub.plan_code,
    status: sub.status,
    isInternalPlan: sub.is_internal === true,
    isInternalComp: sub.is_internal_comp,
    limits,
    features,
  };
}

async function currentUserIsPlatformAdmin(): Promise<boolean> {
  try {
    const ctx = await getCurrentUserContext();
    return isPlatformAdminEmail(ctx.appUser?.email);
  } catch {
    return false;
  }
}

async function recordObservation(args: {
  organizationId: string;
  code: EnforcedLimitCode;
  planCode: string | null;
  decision: EntitlementDecision;
  mode: EntitlementsMode;
  limit: bigint | null;
  current: bigint;
  adding: bigint;
  action: string | null;
  now: Date;
}): Promise<void> {
  const db = getDb();
  if (!db) return;
  await db.execute(sql`
    INSERT INTO entitlement_events
      (organization_id, limit_code, plan_code, decision, mode, limit_value,
       current_value, requested, action, event_day)
    VALUES (${args.organizationId}, ${args.code}, ${args.planCode}, ${args.decision},
       ${args.mode}, ${args.limit === null ? null : args.limit.toString()}::bigint,
       ${args.current.toString()}::bigint, ${args.adding.toString()}::bigint, ${args.action},
       ${observationDay(args.now)}::date)
    ON CONFLICT (organization_id, limit_code, event_day, decision)
    DO UPDATE SET hits = entitlement_events.hits + 1,
                  last_at = now(),
                  current_value = EXCLUDED.current_value,
                  limit_value = EXCLUDED.limit_value,
                  mode = EXCLUDED.mode,
                  action = EXCLUDED.action`);
}

export interface CheckLimitResult {
  /** false ONLY when mode=enforce and the limit would be exceeded. */
  allowed: boolean;
  decision: EntitlementDecision;
  reason: EntitlementReason;
  /** Human message, set only when allowed=false. */
  message?: string;
}

export async function checkLimit(args: {
  organizationId: string;
  code: EnforcedLimitCode;
  /** Units the action would add (default 1). */
  adding?: number;
  /** Free-text label for the observation row, e.g. "createVillaAction". */
  action?: string;
}): Promise<CheckLimitResult> {
  const mode = getEntitlementsMode();
  const adding = BigInt(args.adding ?? 1);
  const allow = (reason: EntitlementReason): CheckLimitResult => ({
    allowed: true,
    decision: "allow",
    reason,
  });
  if (mode === "off") return allow("mode_off");

  try {
    if (await currentUserIsPlatformAdmin()) return allow("platform_admin");
    const info = await loadOrgPlanInfo(args.organizationId);
    // Cheap exemptions first so exempt orgs never pay for the count query.
    if (info.isInternalComp || info.isInternalPlan) return allow("comp_or_internal");
    if (!info.hasSubscription) return allow("no_subscription");
    const limitDefined = info.limits.has(args.code);
    const limit = limitDefined ? (info.limits.get(args.code) ?? null) : null;
    if (!limitDefined) return allow("no_limit_defined");
    if (limit === null) return allow("unlimited");
    const current = await countUsage(args.organizationId, args.code);
    const res = decideEntitlement({
      mode,
      isInternalPlan: info.isInternalPlan,
      isInternalComp: info.isInternalComp,
      isPlatformAdmin: false,
      lookupFailed: false,
      hasSubscription: true,
      limitDefined,
      limit,
      current,
      adding,
    });
    if (res.decision === "allow") return allow(res.reason);
    // Recording must never break the action: swallow + log.
    try {
      await recordObservation({
        organizationId: args.organizationId,
        code: args.code,
        planCode: info.planCode,
        decision: res.decision,
        mode,
        limit,
        current,
        adding,
        action: args.action ?? null,
        now: new Date(),
      });
    } catch (err) {
      console.error("[entitlements] could not record observation", err);
    }
    if (res.decision === "block") {
      return {
        allowed: false,
        decision: "block",
        reason: res.reason,
        message: limitMessage({
          code: args.code,
          planName: info.planName ?? info.planCode ?? "current",
          limit,
          current,
        }),
      };
    }
    return { allowed: true, decision: "observe_block", reason: res.reason };
  } catch (err) {
    // FAIL OPEN.
    console.error("[entitlements] lookup failed — allowing", err);
    return allow("lookup_failed");
  }
}

/**
 * Convenience for server actions: returns an error string to surface when
 * the action must be refused, otherwise null.
 */
export async function limitBlockMessage(
  organizationId: string,
  code: EnforcedLimitCode,
  opts?: { adding?: number; action?: string },
): Promise<string | null> {
  const r = await checkLimit({ organizationId, code, ...opts });
  return r.allowed ? null : (r.message ?? "Plan limit reached.");
}

export interface UsageRow {
  code: EnforcedLimitCode;
  current: bigint;
  /** null = unlimited / not capped by this plan */
  limit: bigint | null;
  defined: boolean;
}

export interface OrgUsageSummary {
  mode: EntitlementsMode;
  plan: OrgPlanInfo;
  exempt: boolean;
  usage: UsageRow[];
}

/** Tenant "Plan & usage" data. Strictly the caller's own org. */
export async function getOrgUsageSummary(organizationId: string): Promise<OrgUsageSummary> {
  const plan = await loadOrgPlanInfo(organizationId);
  const usage: UsageRow[] = [];
  for (const code of ENFORCED_LIMITS) {
    usage.push({
      code,
      current: await countUsage(organizationId, code),
      limit: plan.limits.get(code) ?? null,
      defined: plan.limits.has(code),
    });
  }
  return {
    mode: getEntitlementsMode(),
    plan,
    exempt: plan.isInternalComp || plan.isInternalPlan,
    usage,
  };
}
