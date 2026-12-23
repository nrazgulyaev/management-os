import "server-only";

/**
 * Stage 10.7 Phase 4 #5 — unified AI ledger for SCHEDULED (cron) runs.
 *
 * Scheduled agents historically wrote only `agent_invocation_log` +
 * `agent_outputs`, so `/development-os/settings/ai-usage` (reads
 * `ai_assistant_runs` + `ai_org_usage_monthly`) and `/dashboard/ai`
 * (reads `agent_invocation_log`) each showed half the picture. Every
 * scheduled run now ALSO lands in `ai_assistant_runs` (run_type =
 * 'scheduled') and, when it was a live (non dry-run) run, bumps
 * `ai_org_usage_monthly`. Runs that went through `aiExecute` (the
 * `ctx.complete` seam) are already recorded there — callers skip this
 * helper in that case to avoid double counting.
 *
 * organizationId is mandatory — cron code has no user, never default it.
 */

import { getDb } from "@/lib/db/client";
import { aiAssistantRuns } from "@/lib/db/schema/ai";
import { bumpOrgUsage } from "./execute";

export interface ScheduledRunRecord {
  organizationId: string;
  assistantKey: string;
  status: "completed" | "failed";
  /** Provider model, or 'rule-based' / 'rule-based-dry-run' when no LLM call was made. */
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  /** USD, 4dp (matches ai_assistant_runs numeric(12,4)). */
  costUsd?: number;
  latencyMs?: number;
  inputSummary?: string | null;
  outputSummary?: string | null;
  errorMessage?: string | null;
  /** Bump ai_org_usage_monthly (live runs only; dry-run must not eat quota). */
  bumpUsage: boolean;
}

export async function recordScheduledRun(
  rec: ScheduledRunRecord,
): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  if (!rec.organizationId) {
    throw new Error("recordScheduledRun: organizationId is required");
  }
  const prompt = rec.promptTokens ?? 0;
  const completion = rec.completionTokens ?? 0;
  const cost = rec.costUsd ?? 0;
  const [row] = await db
    .insert(aiAssistantRuns)
    .values({
      organizationId: rec.organizationId,
      assistantKey: rec.assistantKey,
      runType: "scheduled",
      status: rec.status === "completed" ? "succeeded" : rec.status,
      model: rec.model,
      promptTokens: prompt,
      completionTokens: completion,
      totalTokens: prompt + completion,
      latencyMs: rec.latencyMs ?? null,
      inputSummary: rec.inputSummary ?? null,
      outputSummary: rec.outputSummary ? rec.outputSummary.slice(0, 4000) : null,
      errorMessage: rec.errorMessage ?? null,
      inputCostUsd: "0.0000",
      outputCostUsd: "0.0000",
      totalCostUsd: cost.toFixed(4),
      finishedAt: new Date(),
    })
    .returning({ id: aiAssistantRuns.id });
  if (rec.bumpUsage && rec.status === "completed") {
    await bumpOrgUsage({
      organizationId: rec.organizationId,
      promptTokens: prompt,
      completionTokens: completion,
      costUsd: cost,
    });
  }
  return row?.id ?? null;
}
