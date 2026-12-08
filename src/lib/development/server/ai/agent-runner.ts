import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  agentConfigurations,
  agentInvocationLog,
  agentOutputs,
} from "@/lib/db/schema/ai-agents";
import {
  enforceAgentBudget,
  type BudgetCaps,
  type BudgetWindow,
  type BudgetVerdict,
} from "../ai-memory/memory-helpers";
import { loadMemoryContext } from "../ai-memory/memory-loader";
import {
  aiExecute,
  type AiExecuteInput,
  type AiExecuteResult,
} from "@/lib/ai/execute";
import { computeCallCost } from "@/lib/ai/cost";
import { recordScheduledRun } from "@/lib/ai/scheduled-ledger";
import { loadOrgAgentRuntimeConfig } from "@/features/ai-agents/agent-runtime-config";
import {
  planAllowsAgent,
  platformKeyPresent,
} from "@/features/ai-agents/agent-readiness";
import { isAiDryRun } from "@/lib/env";

/**
 * Stage 5.D — Shared runner for the 5 specialized agents + 2 recurring.
 *
 * Each agent supplies:
 *   - agentKey
 *   - per-invocation prep (load source data + memory)
 *   - the "build output" function that returns a structured payload
 *
 * The runner handles:
 *   - configuration lookup
 *   - budget + rate-limit enforcement
 *   - memory context loading
 *   - invocation logging
 *   - persisting agent_outputs row
 *
 * Stage 10.7 Phase 4 #5 — scheduled runs resolve provider/key PER ORG
 * exactly like the manual `aiExecute` path:
 *   - plan entitlement (`ai.agents_basic` / `ai.agents_full`) AND the
 *     per-org `org_ai_agent_config.is_enabled` flag gate the run; an
 *     org that is not entitled / has the agent off is SKIPPED (no rows);
 *   - live = org key present, else platform key not in AI_DRY_RUN;
 *   - `buildOutput` receives `complete()` which routes through
 *     `aiExecute` (org key, else platform default; quota + ledger);
 *   - every run is also recorded in `ai_assistant_runs` (+ usage bump
 *     when live) so ai-usage and /dashboard/ai show the same truth.
 *
 * `organizationId` is mandatory: cron code has no user and must never
 * fall back to a default org - callers iterate orgs explicitly.
 */

export type AgentCompleteFn = (
  req: Omit<
    AiExecuteInput,
    "organizationId" | "assistantKey" | "runType" | "triggeredByUserId"
  >,
) => Promise<AiExecuteResult>;

export interface AgentRunArgs<TOutput> {
  /** Tenant the run belongs to. Explicit - never defaulted. */
  organizationId: string;
  agentKey: string;
  projectId: string | null;
  invocationType:
    | "user_triggered"
    | "cron_recurring"
    | "event_triggered"
    | "webhook_triggered";
  triggeredByUserId?: string | null;
  triggeredByEvent?: string | null;
  scopeEntityType?: string | null;
  scopeEntityId?: string | null;
  /** Provided structured payload (the agent computed it). */
  buildOutput: (args: {
    memoryContext: string;
    memoryIdsUsed: string[];
    /** Org-scoped LLM call (per-org key, else platform default). Recorded in the ledger. */
    complete: AgentCompleteFn;
    /** True when no usable key exists - deterministic/dry-run output only. */
    dryRun: boolean;
  }) => Promise<{
    outputCategory: string;
    title: string;
    summary: string;
    detailedOutput: TOutput;
    recommendedActions: string[];
    affectedEntities?: Record<string, unknown>;
    confidenceLevel?: "low" | "medium" | "high";
    reasoningSummary?: string;
    estimatedCostMinor?: number;
  }>;
}

export interface AgentRunResult {
  ok: boolean;
  status: string;
  invocationId?: string;
  outputCode?: string;
  error?: string;
  budgetVerdict?: BudgetVerdict;
}

async function loadConfig(agentKey: string) {
  const db = getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(agentConfigurations)
    .where(eq(agentConfigurations.agentKey, agentKey))
    .limit(1);
  return rows[0] ?? null;
}

async function loadBudgetWindow(
  organizationId: string,
  agentKey: string,
): Promise<BudgetWindow> {
  const db = getDb();
  if (!db) {
    return {
      spentDailyMinor: 0,
      spentMonthlyMinor: 0,
      invocationsLastHour: 0,
      invocationsToday: 0,
    };
  }
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const monthStart = new Date(
    Date.UTC(todayStart.getUTCFullYear(), todayStart.getUTCMonth(), 1),
  );
  const hourStart = new Date(Date.now() - 60 * 60 * 1000);

  const [spentRow] = await db
    .select({
      daily: sql<string>`COALESCE(SUM(CASE WHEN ${agentInvocationLog.invokedAt} >= ${todayStart.toISOString()} THEN COALESCE(${agentInvocationLog.costMinor}, 0) ELSE 0 END), 0)::text`,
      monthly: sql<string>`COALESCE(SUM(CASE WHEN ${agentInvocationLog.invokedAt} >= ${monthStart.toISOString()} THEN COALESCE(${agentInvocationLog.costMinor}, 0) ELSE 0 END), 0)::text`,
      hourly: sql<string>`COUNT(*) FILTER (WHERE ${agentInvocationLog.invokedAt} >= ${hourStart.toISOString()})::text`,
      today: sql<string>`COUNT(*) FILTER (WHERE ${agentInvocationLog.invokedAt} >= ${todayStart.toISOString()})::text`,
    })
    .from(agentInvocationLog)
    .where(
      and(
        eq(agentInvocationLog.organizationId, organizationId),
        eq(agentInvocationLog.agentKey, agentKey),
      ),
    );

  return {
    spentDailyMinor: Number(spentRow?.daily ?? "0"),
    spentMonthlyMinor: Number(spentRow?.monthly ?? "0"),
    invocationsLastHour: Number(spentRow?.hourly ?? "0"),
    invocationsToday: Number(spentRow?.today ?? "0"),
  };
}

export async function runAgent<TOutput>(
  args: AgentRunArgs<TOutput>,
): Promise<AgentRunResult> {
  const db = getDb();
  if (!db) {
    return { ok: false, status: "failed", error: "DB not configured" };
  }
  const orgId = args.organizationId;
  if (!orgId) {
    return { ok: false, status: "failed", error: "organizationId is required" };
  }
  const config = await loadConfig(args.agentKey);
  if (!config) {
    return {
      ok: false,
      status: "failed",
      error: `agent_configurations row missing for ${args.agentKey}`,
    };
  }
  if (!config.isActive) {
    return { ok: false, status: "failed", error: "agent disabled" };
  }

  // Per-org resolution (same precedence as the manual aiExecute path).
  if (!(await planAllowsAgent(orgId, args.agentKey))) {
    return { ok: false, status: "skipped", error: "not_in_plan" };
  }
  const orgRuntime = await loadOrgAgentRuntimeConfig(orgId, args.agentKey);
  if (!orgRuntime.isEnabled) {
    return { ok: false, status: "skipped", error: "disabled_by_org" };
  }
  const hasOrgKey = Boolean(orgRuntime.provider && orgRuntime.apiKey);
  // AI_DRY_RUN blocks the PLATFORM key only; an org's own key is always live.
  const dryRun = !(hasOrgKey || (platformKeyPresent() && !isAiDryRun()));
  const providerLabel = hasOrgKey
    ? (orgRuntime.provider as string)
    : (config.preferredProvider ?? "anthropic");
  const modelLabel =
    hasOrgKey && orgRuntime.model ? orgRuntime.model : config.preferredModel;

  // Ledger bookkeeping for complete() calls (already in ai_assistant_runs).
  const llm = { calls: 0, promptTokens: 0, completionTokens: 0, costUsd: 0 };
  const complete: AgentCompleteFn = async (req) => {
    const res = await aiExecute({
      ...req,
      organizationId: orgId,
      assistantKey: args.agentKey,
      runType: "scheduled",
      triggeredByUserId: args.triggeredByUserId ?? null,
    });
    if (res.ok) {
      llm.calls += 1;
      llm.promptTokens += res.response.usage.promptTokens;
      llm.completionTokens += res.response.usage.completionTokens;
      llm.costUsd +=
        computeCallCost({
          model: res.response.model,
          promptTokens: res.response.usage.promptTokens,
          completionTokens: res.response.usage.completionTokens,
        })?.totalCostUsd ?? 0;
    }
    return res;
  };

  const caps: BudgetCaps = {
    dailyBudgetMinor: Number(config.dailyBudgetMinor ?? 0n),
    monthlyBudgetMinor: Number(config.monthlyBudgetMinor ?? 0n),
    perInvocationBudgetMinor: Number(config.perInvocationBudgetMinor ?? 0n),
    maxInvocationsPerHour: config.maxInvocationsPerHour,
    maxInvocationsPerDay: config.maxInvocationsPerDay,
  };

  // Pre-flight budget check using a conservative estimate.
  const estCost = caps.perInvocationBudgetMinor || 0;
  const window = await loadBudgetWindow(orgId, args.agentKey);
  const verdict = enforceAgentBudget({
    estimatedCostMinor: estCost,
    caps,
    window,
  });
  if (!verdict.allowed && !dryRun) {
    const reasonStatus =
      verdict.reason === "rate_limit_hour" ||
      verdict.reason === "rate_limit_day"
        ? "rate_limited"
        : "budget_exceeded";
    const inv = await db
      .insert(agentInvocationLog)
      .values({
        organizationId: orgId,
        agentKey: args.agentKey,
        invocationType: args.invocationType,
        triggeredByUserId: args.triggeredByUserId ?? null,
        triggeredByEvent: args.triggeredByEvent ?? null,
        projectId: args.projectId,
        scopeEntityType: args.scopeEntityType ?? null,
        scopeEntityId: args.scopeEntityId ?? null,
        providerUsed: "skipped",
        status: reasonStatus,
        completedAt: new Date(),
      })
      .returning({ id: agentInvocationLog.id });
    return {
      ok: false,
      status: reasonStatus,
      invocationId: inv[0].id,
      budgetVerdict: verdict,
    };
  }

  const startedAt = Date.now();

  // Memory context.
  let memoryContext = "";
  let memoryIdsUsed: string[] = [];
  if (config.usesMemory && args.projectId) {
    const loaded = await loadMemoryContext({
      organizationId: orgId,
      projectId: args.projectId,
      memoryTypes: (config.memoryTypesRelevant ?? []) as never,
      limit: config.maxMemoryItemsLoaded,
    });
    memoryContext = loaded.context;
    memoryIdsUsed = loaded.idsUsed;
  }

  let output;
  try {
    output = await args.buildOutput({
      memoryContext,
      memoryIdsUsed,
      complete,
      dryRun,
    });
  } catch (e) {
    const inv = await db
      .insert(agentInvocationLog)
      .values({
        organizationId: orgId,
        agentKey: args.agentKey,
        invocationType: args.invocationType,
        triggeredByUserId: args.triggeredByUserId ?? null,
        triggeredByEvent: args.triggeredByEvent ?? null,
        projectId: args.projectId,
        scopeEntityType: args.scopeEntityType ?? null,
        scopeEntityId: args.scopeEntityId ?? null,
        memoryItemsLoaded: memoryIdsUsed.length,
        memoryIdsUsed,
        providerUsed: dryRun ? "dry_run" : providerLabel,
        status: "failed",
        errorMessage: e instanceof Error ? e.message : "unknown",
        completedAt: new Date(),
        durationMs: Date.now() - startedAt,
      })
      .returning({ id: agentInvocationLog.id });
    if (llm.calls === 0) {
      await recordScheduledRun({
        organizationId: orgId,
        assistantKey: args.agentKey,
        status: "failed",
        model: dryRun ? "rule-based-dry-run" : "rule-based",
        latencyMs: Date.now() - startedAt,
        inputSummary: `scheduled:${args.invocationType}`,
        errorMessage: e instanceof Error ? e.message : "unknown",
        bumpUsage: false,
      }).catch(() => null);
    }
    return {
      ok: false,
      status: "failed",
      invocationId: inv[0].id,
      error: e instanceof Error ? e.message : "unknown",
    };
  }

  // USD cents. Real LLM spend (from complete()) wins over the agent's estimate.
  const costMinor = dryRun
    ? 0
    : llm.calls > 0
      ? Math.round(llm.costUsd * 100)
      : (output.estimatedCostMinor ?? 0);

  // Persist invocation.
  const invInsert = await db
    .insert(agentInvocationLog)
    .values({
      organizationId: orgId,
      agentKey: args.agentKey,
      invocationType: args.invocationType,
      triggeredByUserId: args.triggeredByUserId ?? null,
      triggeredByEvent: args.triggeredByEvent ?? null,
      projectId: args.projectId,
      scopeEntityType: args.scopeEntityType ?? null,
      scopeEntityId: args.scopeEntityId ?? null,
      memoryItemsLoaded: memoryIdsUsed.length,
      memoryIdsUsed,
      providerUsed: dryRun ? "dry_run" : providerLabel,
      modelUsed: dryRun ? null : modelLabel,
      costMinor: BigInt(costMinor),
      status: dryRun ? "dry_run" : "completed",
      outputSummary: output.summary,
      outputFull: output.detailedOutput as never,
      operatorReviewStatus: config.requiresOperatorReview
        ? "awaiting_review"
        : "no_review_needed",
      completedAt: new Date(),
      durationMs: Date.now() - startedAt,
    })
    .returning({ id: agentInvocationLog.id });
  const invocationId = invInsert[0].id;

  // Unified ledger: LLM calls were recorded by aiExecute; rule-based /
  // dry-run runs get a ledger row here so both pages tell the same story.
  if (llm.calls === 0) {
    await recordScheduledRun({
      organizationId: orgId,
      assistantKey: args.agentKey,
      status: "completed",
      model: dryRun ? "rule-based-dry-run" : "rule-based",
      latencyMs: Date.now() - startedAt,
      inputSummary: `scheduled:${args.invocationType}`,
      outputSummary: output.summary,
      bumpUsage: !dryRun,
    }).catch((e) =>
      console.error(
        "[agent-runner] ledger write failed",
        e instanceof Error ? e.message : e,
      ),
    );
  }

  // Generate next output_code: AGT-OUT-YYYY-NNNN
  const yyyy = new Date().getUTCFullYear();
  const seqRow = await db.execute<{ n: string }>(sql`
    SELECT COUNT(*)::text AS n FROM agent_outputs
     WHERE output_code LIKE ${`AGT-OUT-${yyyy}-%`}
  `);
  const seq =
    Number(
      rowsOf<{ n: string }>(seqRow)[0]?.n ?? "0",
    ) + 1;
  const outputCode = `AGT-OUT-${yyyy}-${String(seq).padStart(4, "0")}`;

  await db.insert(agentOutputs).values({
    outputCode,
    agentKey: args.agentKey,
    invocationLogId: invocationId,
    organizationId: orgId,
    projectId: args.projectId,
    scopeEntityType: args.scopeEntityType ?? null,
    scopeEntityId: args.scopeEntityId ?? null,
    outputCategory: output.outputCategory,
    title: output.title,
    summary: output.summary,
    detailedOutput: output.detailedOutput as never,
    recommendedActions: output.recommendedActions,
    affectedEntities: output.affectedEntities ?? null,
    confidenceLevel: output.confidenceLevel ?? "medium",
    reasoningSummary: output.reasoningSummary ?? null,
    status: config.requiresOperatorReview
      ? "awaiting_review"
      : "approved",
  });

  return {
    ok: true,
    status: dryRun ? "dry_run" : "completed",
    invocationId,
    outputCode,
  };
}
