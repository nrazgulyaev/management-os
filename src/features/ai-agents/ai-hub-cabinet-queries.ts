import "server-only";

import { unstable_cache } from "next/cache";
import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import type { AgentLiveStatus } from "./agent-config-keys";
import { resolveAgentReadiness } from "./agent-readiness";

/**
 * Sprint TASK-6-DATA-PART-2 — Mgmt OS AI Hub cabinet reads.
 *
 * `org_ai_agent_config` is seeded by DEMO-1 (5 agents). The
 * `agent_invocation_log` / `agent_outputs` tables exist but are
 * empty until agents actually run — cabinet renders empty states.
 *
 * All reads org-scoped via requireOrgId() (TENANT-1).
 */

/** Canonical Mgmt-side agent set. Overlaid with org_ai_agent_config
 *  rows so disabled-by-default agents still surface as "Planned". */
const MGMT_AGENT_REGISTRY: Array<{
  agentKey: string;
  displayName: string;
  tone: "emerald" | "gold" | "sage" | "stone" | "terracotta" | "ink";
  target: string;
  phase: string;
  description: string;
}> = [
  {
    agentKey: "executive_business",
    displayName: "Investor Assistant",
    tone: "emerald",
    target: "Investor · Owner · Delegate",
    phase: "v3",
    description: "Explains owner statements with line-by-line citations. Never invents a number.",
  },
  {
    agentKey: "tax_assistant",
    displayName: "Finance Analyst",
    tone: "gold",
    target: "Finance Manager · Director · Accountant",
    phase: "v3",
    description: "GOP, NOI, ADR, RevPAR, variance detection and narrative drafting across the portfolio.",
  },
  {
    agentKey: "daily_digest",
    displayName: "Operations Copilot",
    tone: "sage",
    target: "Ops Manager · Property Manager · Housekeeping",
    phase: "v4",
    description: "Today's turnovers, SLA risk, task reassignment, complaint summaries.",
  },
  {
    agentKey: "weekly_plan",
    displayName: "Maintenance Assistant",
    tone: "stone",
    target: "Ops Manager · Technician",
    phase: "v4",
    description: "Draft resolutions, lookup warranty documents, propose purchase requests.",
  },
  {
    agentKey: "marketing_assistant",
    displayName: "Marketing Assistant",
    tone: "terracotta",
    target: "Marketing · Sales",
    phase: "v3",
    description: "Per-villa launch copy, channel briefs, agent decks — tuned weekly.",
  },
  {
    agentKey: "procurement_analyst",
    displayName: "Procurement Assistant",
    tone: "emerald",
    target: "Procurement Manager · Ops",
    phase: "v5",
    description: "Low-stock forecasts, supplier scoring, draft POs — never auto-sent.",
  },
  {
    agentKey: "inbox",
    displayName: "Inbox Aggregator",
    tone: "ink",
    target: "Director · Operator",
    phase: "v4",
    description: "Aggregates agent suggestions into one human-review queue.",
  },
  {
    agentKey: "memory",
    displayName: "Project Memory",
    tone: "sage",
    target: "All agents",
    phase: "v6",
    description: "Shared semantic memory. Every fact written once, recalled by everyone.",
  },
];

/** Platform-managed agents: subscribed + Vault key = live. */
function platformStatus(
  subEnabled: boolean,
  hasKey: boolean,
): { isLive: boolean; status: AgentLiveStatus } {
  const status: AgentLiveStatus = !subEnabled
    ? "off"
    : hasKey
      ? "live"
      : "no_key";
  return { isLive: status === "live", status };
}

export interface AiAgentCard {
  agentKey: string;
  displayName: string;
  tone: string;
  target: string;
  phase: string;
  description: string;
  /** True only when status === "live" (entitled + enabled + usable key). */
  isLive: boolean;
  /** Stage 10.7 P4 #5 - honest state: live / dry_run / not_in_plan / no_key / off. */
  status: AgentLiveStatus;
  /** Last REAL (non dry-run) run, ISO, or null. */
  lastRealRunAt: string | null;
  provider: string | null;
  model: string | null;
  /** P5.6 — present iff this agent is wired through the new
   *  platform_agent_configs system. UI uses this to link to the
   *  chat surface vs the legacy v3 placeholders. */
  platformAgentId: string | null;
  platformAgentCode: string | null;
}

/**
 * P5.6.1 — joined read across the new platform_agent_configs +
 * org_agent_subscriptions tables (preferred) AND the legacy
 * `org_ai_agent_config` flags (still active for unmigrated agents).
 *
 * Liveness rule for the "N of M live" counter:
 *   · Platform-managed: is_active AND subscription.is_enabled AND
 *     vault_secret_name IS NOT NULL (i.e. has an API key).
 *   · Legacy: org_ai_agent_config.is_enabled = TRUE.
 *
 * Agents present in `platform_agent_configs` win when both sources
 * agree on the agent_code — the new path has a real Vault key + budget
 * gate; the legacy path was just a boolean checkbox.
 */
/** Dev OS agents use the `_dev` code suffix (e.g. daily_digest_dev). */
export function isDevOsPlatformAgent(code: string): boolean {
  return code.endsWith("_dev");
}

export async function listAgentsForCabinet(): Promise<AiAgentCard[]> {
  const db = getDb();
  const orgId = await requireOrgId().catch(() => null);
  if (!db || !orgId) {
    return MGMT_AGENT_REGISTRY.map((a) => ({
      ...a,
      isLive: false,
      status: "off" as const,
      lastRealRunAt: null,
      provider: null,
      model: null,
      platformAgentId: null,
      platformAgentCode: null,
    }));
  }

  // PERF (Phase 4): both org-scoped reads (config/subscription toggles change
  // rarely) are cached together per-org for 120s. Org resolved OUTSIDE the
  // cache, passed as a key-part. Payload is plain strings/booleans — no bigint.
  // The registry merge/Map-building runs live below on the cached rows.
  const { legacy: legacyData, platform: platformData } = await unstable_cache(
    async () => {
      const cdb = getDb();
      if (!cdb) {
        return {
          legacy: [] as Array<{
            agent_key: string;
            is_enabled: boolean;
            provider: string | null;
            model: string | null;
          }>,
          platform: [] as Array<{
            id: string;
            agent_code: string;
            display_name: string;
            description: string | null;
            provider: string;
            model: string;
            is_active: boolean;
            has_key: boolean;
            sub_enabled: boolean | null;
          }>,
        };
      }
      // Legacy org_ai_agent_config
      const legacyRows = await cdb.execute<{
        agent_key: string;
        is_enabled: boolean;
        provider: string | null;
        model: string | null;
      }>(sql`
    SELECT agent_key, is_enabled, provider, model
      FROM org_ai_agent_config
     WHERE organization_id = ${orgId}
  `);
      // New platform_agent_configs + subscription
      const platformRows = await cdb.execute<{
        id: string;
        agent_code: string;
        display_name: string;
        description: string | null;
        provider: string;
        model: string;
        is_active: boolean;
        has_key: boolean;
        sub_enabled: boolean | null;
      }>(sql`
    SELECT pa.id::text                  AS id,
           pa.agent_code                 AS agent_code,
           pa.display_name               AS display_name,
           pa.description                AS description,
           pa.provider                   AS provider,
           pa.model                      AS model,
           pa.is_active                  AS is_active,
           (pa.vault_secret_name IS NOT NULL) AS has_key,
           oas.is_enabled                AS sub_enabled
      FROM platform_agent_configs pa
      LEFT JOIN org_agent_subscriptions oas
             ON oas.agent_id = pa.id
            AND oas.organization_id = ${orgId}
     WHERE pa.is_active = TRUE
  `);
      return {
        // SHAPE-FIX-1: rowsOf() handles postgres-js's Array return shape.
        legacy: rowsOf<{
          agent_key: string;
          is_enabled: boolean;
          provider: string | null;
          model: string | null;
        }>(legacyRows),
        platform: rowsOf<{
          id: string;
          agent_code: string;
          display_name: string;
          description: string | null;
          provider: string;
          model: string;
          is_active: boolean;
          has_key: boolean;
          sub_enabled: boolean | null;
        }>(platformRows),
      };
    },
    ["ai", "agents-cabinet", orgId],
    { revalidate: 120 },
  )();

  const legacyByKey = new Map<
    string,
    { isEnabled: boolean; provider: string | null; model: string | null }
  >();
  for (const r of legacyData) {
    legacyByKey.set(r.agent_key, {
      isEnabled: r.is_enabled,
      provider: r.provider,
      model: r.model,
    });
  }

  const platformByCode = new Map<
    string,
    {
      id: string;
      displayName: string;
      description: string | null;
      provider: string;
      model: string;
      hasKey: boolean;
      subEnabled: boolean;
    }
  >();
  for (const r of platformData) {
    platformByCode.set(r.agent_code, {
      id: r.id,
      displayName: r.display_name,
      description: r.description,
      provider: r.provider,
      model: r.model,
      hasKey: r.has_key,
      subEnabled: r.sub_enabled === true,
    });
  }

  // Honest per-org state for legacy (org_ai_agent_config) agents:
  // plan entitlement AND enabled AND usable key (org key or non-dry-run
  // platform key). Computed live (cheap) outside the 120s config cache.
  const readiness = await resolveAgentReadiness(
    orgId,
    MGMT_AGENT_REGISTRY.map((a) => a.agentKey),
  ).catch(() => new Map());

  // Merge registry rows with platform/legacy overrides.
  const registryCards: AiAgentCard[] = MGMT_AGENT_REGISTRY.map((a) => {
    const platform = platformByCode.get(a.agentKey);
    const legacy = legacyByKey.get(a.agentKey);
    if (platform) {
      return {
        ...a,
        // Prefer the platform-managed displayName so the "tax_assistant"
        // registry slot picks up "Tax Assistant" instead of the older
        // "Finance Analyst" label once seeded.
        displayName: platform.displayName,
        description: platform.description ?? a.description,
        provider: platform.provider,
        model: platform.model,
        ...platformStatus(platform.subEnabled, platform.hasKey),
        lastRealRunAt: readiness.get(a.agentKey)?.lastRealRunAt ?? null,
        platformAgentId: platform.id,
        platformAgentCode: a.agentKey,
      };
    }
    const r = readiness.get(a.agentKey);
    const status: AgentLiveStatus = r?.status ?? "off";
    return {
      ...a,
      provider: legacy?.provider ?? null,
      model: legacy?.model ?? null,
      isLive: status === "live",
      status,
      lastRealRunAt: r?.lastRealRunAt ?? null,
      platformAgentId: null,
      platformAgentCode: null,
    };
  });

  // Add platform-managed agents that are NOT in the legacy registry
  // (new agents seeded after the registry was frozen).
  const registryCodes = new Set(MGMT_AGENT_REGISTRY.map((a) => a.agentKey));
  const platformOnly: AiAgentCard[] = [];
  for (const [code, p] of platformByCode) {
    if (registryCodes.has(code)) continue;
    // Construction (Dev OS) agents belong to the Development OS hub, not the
    // Management OS one. platform_agent_configs.scope is "global" for all
    // rows, so the product is told apart by the agent-code convention.
    if (isDevOsPlatformAgent(code)) continue;
    platformOnly.push({
      agentKey: code,
      displayName: p.displayName,
      tone: "ink",
      target: "Subscribed organizations",
      phase: "platform",
      description: p.description ?? "",
      provider: p.provider,
      model: p.model,
      ...platformStatus(p.subEnabled, p.hasKey),
      lastRealRunAt: null,
      platformAgentId: p.id,
      platformAgentCode: code,
    });
  }

  return [...registryCards, ...platformOnly];
}
