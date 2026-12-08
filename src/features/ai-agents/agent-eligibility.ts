import "server-only";

/**
 * Agent eligibility + per-org runtime config resolvers.
 *
 * Moved OUT of the "use server" agent-config-actions module: every export of
 * a "use server" file is a public RPC, and these take a caller-supplied
 * organizationId (anyone could read another org's plan/enabled state and its
 * custom prompt/tone). Server code passes the org it already resolved.
 */

import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { orgAiAgentConfig } from "@/lib/db/schema/org-ai-agent-config";
import { checkAgentPlan } from "./agent-readiness";
import {
  CONFIGURABLE_AGENTS,
  DEFAULT_KNOWLEDGE_SOURCES,
  type ConfigurableAgentKey,
  type AgentMode,
  type KnowledgeSources,
} from "./agent-config-keys";

// ============================================================================
// Eligibility — composes plan-tier (Stage 7.B) + per-org override (this table)
// ============================================================================

export type AgentEligibility =
  | { eligible: true; reason: "plan_allows_and_enabled" }
  | {
      eligible: false;
      reason:
        | "no_subscription"
        | "plan_excludes_agent"
        | "disabled_by_org"
        | "unknown_agent";
    };

/**
 * Resolves whether an agent is currently runnable for an org.
 * Compose: plan-tier check (via `plan_features`) AND per-org override.
 */
export async function getAgentEligibility(
  organizationId: string,
  agentKey: string,
): Promise<AgentEligibility> {
  if (!CONFIGURABLE_AGENTS.includes(agentKey as ConfigurableAgentKey)) {
    return { eligible: false, reason: "unknown_agent" };
  }

  // Tier 3 (Opus) requires `ai.agents_full`; Tier 1+2 accept basic OR full
  // (full is a superset). Shared with the scheduler + hub badges.
  const plan = await checkAgentPlan(organizationId, agentKey);
  if (!plan.allowed) {
    return { eligible: false, reason: plan.reason };
  }

  const db = requireDb();
  const override = await db
    .select({ isEnabled: orgAiAgentConfig.isEnabled })
    .from(orgAiAgentConfig)
    .where(
      and(
        eq(orgAiAgentConfig.organizationId, organizationId),
        eq(orgAiAgentConfig.agentKey, agentKey),
      ),
    )
    .limit(1)
    .then((rows) => rows[0]);

  if (override && !override.isEnabled) {
    return { eligible: false, reason: "disabled_by_org" };
  }
  return { eligible: true, reason: "plan_allows_and_enabled" };
}

// ============================================================================
// Agent mode + tone + knowledge sources (Block 03 — no-code config)
//
// AgentMode / KnowledgeSources / DEFAULT_KNOWLEDGE_SOURCES are defined in the
// pure `agent-config-keys` module (a "use server" file may only export async
// functions) and imported above; client components import them from there.
// ============================================================================

interface AgentRuntimeConfig {
  mode: AgentMode;
  tone: string | null;
  knowledgeSources: KnowledgeSources;
  customPrompt: string | null;
}

function coerceKnowledgeSources(raw: unknown): KnowledgeSources {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_KNOWLEDGE_SOURCES };
  const r = raw as Record<string, unknown>;
  return {
    conversation: r.conversation !== false,
    project_memory: r.project_memory !== false,
    templates: r.templates !== false,
  };
}

/**
 * Resolve the full per-org runtime config for an agent — mode, tone,
 * knowledge sources, custom prompt. Used by the inbox→agent draft loop so
 * the drafter honors the operator's no-code settings. Falls back to safe
 * defaults (mode='semi' / all sources on / no custom prompt) when no row
 * exists or the agent key is unknown.
 */
export async function getAgentRuntimeConfig(
  organizationId: string,
  agentKey: string,
): Promise<AgentRuntimeConfig> {
  const fallback: AgentRuntimeConfig = {
    mode: "semi",
    tone: null,
    knowledgeSources: { ...DEFAULT_KNOWLEDGE_SOURCES },
    customPrompt: null,
  };
  if (!CONFIGURABLE_AGENTS.includes(agentKey as ConfigurableAgentKey)) {
    return fallback;
  }
  const db = requireDb();
  const row = await db
    .select({
      agentMode: orgAiAgentConfig.agentMode,
      tone: orgAiAgentConfig.tone,
      knowledgeSources: orgAiAgentConfig.knowledgeSources,
      customPrompt: orgAiAgentConfig.customPrompt,
      isEnabled: orgAiAgentConfig.isEnabled,
    })
    .from(orgAiAgentConfig)
    .where(
      and(
        eq(orgAiAgentConfig.organizationId, organizationId),
        eq(orgAiAgentConfig.agentKey, agentKey),
      ),
    )
    .limit(1)
    .then((rows) => rows[0]);
  if (!row) return fallback;
  // A disabled agent is treated as mode 'off' regardless of the stored
  // mode — the toggle is the hard kill-switch.
  const storedMode =
    row.agentMode === "auto" || row.agentMode === "off" ? row.agentMode : "semi";
  return {
    mode: row.isEnabled ? storedMode : "off",
    tone: row.tone ?? null,
    knowledgeSources: coerceKnowledgeSources(row.knowledgeSources),
    customPrompt: row.customPrompt ?? null,
  };
}
