import "server-only";

/**
 * W7 — platform-admin read side for plan entitlements. CROSS-TENANT by
 * design: only call from pages behind the (platform-app) super-admin gate.
 */

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { ENFORCED_LIMITS, usageLevel, type EnforcedLimitCode } from "./entitlements-pure";

export interface OrgLimitStatus {
  organizationId: string;
  organizationCode: string;
  name: string;
  planCode: string;
  planName: string;
  exempt: boolean;
  limits: Array<{
    code: EnforcedLimitCode;
    current: bigint;
    limit: bigint | null;
    level: ReturnType<typeof usageLevel>;
  }>;
  worst: ReturnType<typeof usageLevel>;
}

export interface EntitlementEventRow {
  organizationId: string;
  organizationCode: string;
  name: string;
  limitCode: string;
  planCode: string | null;
  decision: string;
  limitValue: bigint | null;
  currentValue: bigint;
  hits: number;
  lastAt: Date;
}

const RANK = { ok: 0, warn: 1, full: 2, over: 3 } as const;

export async function listOrgLimitStatus(): Promise<OrgLimitStatus[]> {
  const db = getDb();
  if (!db) return [];
  const orgs = rowsOf<{
    id: string;
    organization_code: string;
    name: string;
    plan_code: string;
    display_name: string | null;
    is_internal: boolean | null;
    is_internal_comp: boolean;
  }>(
    await db.execute(sql`
      SELECT DISTINCT ON (o.id) o.id, o.organization_code, o.name, s.plan_code,
             p.display_name, p.is_internal, s.is_internal_comp
      FROM organizations o
      JOIN org_subscriptions s ON s.organization_id = o.id
      LEFT JOIN subscription_plans p ON p.plan_code = s.plan_code
      ORDER BY o.id, s.created_at ASC`),
  );
  const feat = rowsOf<{ plan_code: string; flag_code: string; limit_value: string | null }>(
    await db.execute(sql`
      SELECT plan_code, flag_code, limit_value::text AS limit_value
      FROM plan_features WHERE is_enabled = true AND flag_code LIKE 'limit.%'`),
  );
  const limitsByPlan = new Map<string, Map<string, bigint | null>>();
  for (const f of feat) {
    const m = limitsByPlan.get(f.plan_code) ?? new Map();
    m.set(f.flag_code, f.limit_value == null ? null : BigInt(f.limit_value));
    limitsByPlan.set(f.plan_code, m);
  }
  const num = async (q: ReturnType<typeof sql>) => {
    const m = new Map<string, bigint>();
    for (const r of rowsOf<{ org: string; n: string }>(await db.execute(q))) {
      m.set(r.org, BigInt(r.n));
    }
    return m;
  };
  const villas = await num(sql`
    SELECT p.organization_id::text AS org, count(*)::text AS n
    FROM villas v JOIN projects p ON p.id = v.project_id
    WHERE v.status <> 'archived' GROUP BY 1`);
  const projects = await num(sql`
    SELECT organization_id::text AS org, count(*)::text AS n
    FROM projects WHERE status <> 'archived' GROUP BY 1`);
  const seats = await num(sql`
    SELECT org, sum(n)::text AS n FROM (
      SELECT u.organization_id::text AS org, count(*) AS n FROM app_users u
       WHERE u.status IN ('active','invited') AND u.investor_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM app_users_owners o WHERE o.app_user_id = u.id)
       GROUP BY 1
      UNION ALL
      SELECT t.organization_id::text, count(*) FROM team_invitations t
       WHERE t.status = 'pending' AND t.owner_id IS NULL GROUP BY 1
    ) x GROUP BY org`);
  const usageMaps: Record<EnforcedLimitCode, Map<string, bigint>> = {
    "limit.villa_count": villas,
    "limit.project_count": projects,
    "limit.user_seats": seats,
  };
  return orgs.map((o) => {
    const planLimits = limitsByPlan.get(o.plan_code) ?? new Map();
    const exempt = o.is_internal_comp || o.is_internal === true;
    const limits = ENFORCED_LIMITS.map((code) => {
      const limit = planLimits.has(code) ? (planLimits.get(code) ?? null) : null;
      const current = usageMaps[code].get(o.id) ?? 0n;
      return { code, current, limit, level: usageLevel(current, limit) };
    });
    const worst = limits.reduce<ReturnType<typeof usageLevel>>(
      (w, l) => (RANK[l.level] > RANK[w] ? l.level : w),
      "ok",
    );
    return {
      organizationId: o.id,
      organizationCode: o.organization_code,
      name: o.name,
      planCode: o.plan_code,
      planName: o.display_name ?? o.plan_code,
      exempt,
      limits,
      worst: exempt ? "ok" : worst,
    };
  });
}

export async function listEntitlementEvents(days = 30): Promise<EntitlementEventRow[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{
    organization_id: string;
    organization_code: string;
    name: string;
    limit_code: string;
    plan_code: string | null;
    decision: string;
    limit_value: string | null;
    current_value: string;
    hits: number;
    last_at: Date | string;
  }>(
    await db.execute(sql`
      SELECT e.organization_id, o.organization_code, o.name, e.limit_code, e.plan_code,
             e.decision, e.limit_value::text AS limit_value,
             e.current_value::text AS current_value, e.hits, e.last_at
      FROM entitlement_events e JOIN organizations o ON o.id = e.organization_id
      WHERE e.event_day >= (now() AT TIME ZONE 'UTC')::date - ${days}::int
      ORDER BY e.last_at DESC LIMIT 500`),
  );
  return rows.map((r) => ({
    organizationId: r.organization_id,
    organizationCode: r.organization_code,
    name: r.name,
    limitCode: r.limit_code,
    planCode: r.plan_code,
    decision: r.decision,
    limitValue: r.limit_value == null ? null : BigInt(r.limit_value),
    currentValue: BigInt(r.current_value),
    hits: r.hits,
    lastAt: new Date(r.last_at),
  }));
}
