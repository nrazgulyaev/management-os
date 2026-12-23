import "server-only";

/**
 * Stage 10.7 Phase 4 #5 — honest per-org agent state (server-only).
 *
 * One source of truth for the hub badges and the scheduler:
 *   status = entitled by plan AND enabled AND a usable key
 *            (org key, or a platform key that is NOT in dry-run).
 *
 * `AI_DRY_RUN` only blocks the PLATFORM key — an org that saved its own
 * key gets live calls. Every read is scoped by the caller-supplied
 * organizationId (resolved by the caller via requireOrgId()/the cron's
 * explicit org loop — never client input).
 */

import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { orgAiAgentConfig } from "@/lib/db/schema/org-ai-agent-config";
import { aiAssistantRuns } from "@/lib/db/schema/ai";
import { agentInvocationLog } from "@/lib/db/schema/ai-agents";
import { getFeatureForOrg } from "@/lib/billing/gating";
import { agentCodeToTier } from "@/lib/ai/router/tier-rules";
import { isAiDryRun } from "@/lib/env";
import {
  deriveAgentStatus,
  type AgentLiveStatus,
} from "./agent-config-keys";

export interface AgentReadiness {
  agentKey: string;
  status: AgentLiveStatus;
  planAllows: boolean;
  enabled: boolean;
  hasOrgKey: boolean;
  /** Last REAL (non dry-run) run, ISO string, or null. */
  lastRealRunAt: string | null;
}

export function platformKeyPresent(): boolean {
  return Boolean(
    process.env.ANTHROPIC_API_KEY ||
      process.env.OPENAI_API_KEY ||
      process.env.GEMINI_API_KEY,
  );
}

export type AgentPlanCheck =
  | { allowed: true }
  | { allowed: false; reason: "no_subscription" | "plan_excludes_agent" };

/**
 * Plan entitlement for one agent. Tier 3 (Opus) needs `ai.agents_full`;
 * Tier 1+2 need `ai.agents_basic` OR `ai.agents_full` (full is a superset -
 * Pro/Enterprise/Internal carry only the full flag in the seed, so checking
 * basic alone locked Tier 1/2 agents out of the top plans).
 */
export async function checkAgentPlan(
  organizationId: string,
  agentKey: string,
): Promise<AgentPlanCheck> {
  const tier = agentCodeToTier(agentKey);
  const flags = tier === 3 ? ["ai.agents_full"] : ["ai.agents_basic", "ai.agents_full"];
  let reason: "no_subscription" | "plan_excludes_agent" = "plan_excludes_agent";
  for (const flag of flags) {
    const res = await getFeatureForOrg(organizationId, flag);
    if (res.enabled) return { allowed: true };
    if (res.reason === "no_subscription") reason = "no_subscription";
  }
  return { allowed: false, reason };
}

export async function planAllowsAgent(
  organizationId: string,
  agentKey: string,
): Promise<boolean> {
  return (await checkAgentPlan(organizationId, agentKey)).allowed;
}

export async function resolveAgentReadiness(
  organizationId: string,
  agentKeys: readonly string[],
): Promise<Map<string, AgentReadiness>> {
  const out = new Map<string, AgentReadiness>();
  const db = getDb();

  // Plan check once per tier bucket (tier 3 vs 1/2), not per agent.
  const planCache = new Map<boolean, boolean>();
  async function allowed(agentKey: string): Promise<boolean> {
    const full = agentCodeToTier(agentKey) === 3;
    if (!planCache.has(full)) {
      planCache.set(full, await planAllowsAgent(organizationId, agentKey));
    }
    return planCache.get(full) as boolean;
  }

  const cfg = new Map<string, { isEnabled: boolean; hasKey: boolean }>();
  const lastReal = new Map<string, Date>();
  if (db && agentKeys.length > 0) {
    const rows = await db
      .select({
        agentKey: orgAiAgentConfig.agentKey,
        isEnabled: orgAiAgentConfig.isEnabled,
        provider: orgAiAgentConfig.provider,
        keyAt: orgAiAgentConfig.apiKeySetAt,
      })
      .from(orgAiAgentConfig)
      .where(
        and(
          eq(orgAiAgentConfig.organizationId, organizationId),
          inArray(orgAiAgentConfig.agentKey, [...agentKeys]),
        ),
      );
    for (const r of rows) {
      cfg.set(r.agentKey, {
        isEnabled: r.isEnabled,
        hasKey: Boolean(r.provider) && r.keyAt !== null,
      });
    }

    // Last real run: unified ledger (ai_assistant_runs) minus dry-run stubs.
    const runs = await db
      .select({
        agentKey: aiAssistantRuns.assistantKey,
        at: aiAssistantRuns.createdAt,
      })
      .from(aiAssistantRuns)
      .where(
        and(
          eq(aiAssistantRuns.organizationId, organizationId),
          inArray(aiAssistantRuns.assistantKey, [...agentKeys]),
          inArray(aiAssistantRuns.status, ["succeeded", "success"]),
          ne(aiAssistantRuns.model, "dry-run-stub"),
          ne(aiAssistantRuns.model, "rule-based-dry-run"),
        ),
      )
      .orderBy(desc(aiAssistantRuns.createdAt))
      .limit(200);
    for (const r of runs) {
      if (!lastReal.has(r.agentKey)) lastReal.set(r.agentKey, r.at);
    }
    // Legacy ledger rows (pre-unification cron runs): completed = real.
    const legacy = await db
      .select({
        agentKey: agentInvocationLog.agentKey,
        at: agentInvocationLog.invokedAt,
      })
      .from(agentInvocationLog)
      .where(
        and(
          eq(agentInvocationLog.organizationId, organizationId),
          inArray(agentInvocationLog.agentKey, [...agentKeys]),
          eq(agentInvocationLog.status, "completed"),
        ),
      )
      .orderBy(desc(agentInvocationLog.invokedAt))
      .limit(200);
    for (const r of legacy) {
      const prev = lastReal.get(r.agentKey);
      if (!prev || r.at > prev) lastReal.set(r.agentKey, r.at);
    }
  }

  const platformPresent = platformKeyPresent();
  const platformDry = isAiDryRun();
  for (const agentKey of agentKeys) {
    const c = cfg.get(agentKey);
    const planAllows = await allowed(agentKey);
    const enabled = c ? c.isEnabled : true;
    const hasOrgKey = c?.hasKey ?? false;
    out.set(agentKey, {
      agentKey,
      planAllows,
      enabled,
      hasOrgKey,
      status: deriveAgentStatus({
        planAllows,
        enabled,
        hasOrgKey,
        platformKeyPresent: platformPresent,
        platformDryRun: platformDry,
      }),
      lastRealRunAt: lastReal.get(agentKey)?.toISOString() ?? null,
    });
  }
  return out;
}
