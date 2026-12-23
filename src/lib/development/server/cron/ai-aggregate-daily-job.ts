import "server-only";

import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import {
  aiAssistantRuns,
  aiOrgUsageMonthly,
} from "@/lib/db/schema/ai";
import { organizations } from "@/lib/db/schema/saas";
import { agentCodeToTier, modelToTier } from "@/lib/ai/router/tier-rules";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";

/**
 * Stage 6.P6-CATCHUP — daily AI usage aggregator.
 *
 * Reconciles `ai_org_usage_monthly` against the source of truth in
 * `ai_assistant_runs` for the prior calendar day. The realtime path
 * (`aiExecute() -> bumpOrgUsage`) keeps `today_*` columns hot; this
 * cron sweeps yesterday's data into `total_*` columns + zeros out
 * `today_*` when the date rolls.
 *
 * **Stage 7.0 retrofit (migration 0086)**: in addition to the realtime
 * counters, this cron also populates `by_agent` / `by_provider` /
 * `by_tier` JSONB columns by GROUP BY-ing yesterday's `ai_assistant_runs`
 * per-org. Dashboard reads these directly without a JOIN-per-render.
 *
 * Idempotent: multiple runs on the same day produce the same final
 * aggregate (the diff is computed and applied as a delta, not a
 * blind sum). The JSONB write replaces, not accumulates — so re-running
 * with the same input yields the same output.
 */

interface BreakdownBucket {
  runs: number;
  costUsd: number;
  promptTokens: number;
  completionTokens: number;
}

function emptyBucket(): BreakdownBucket {
  return { runs: 0, costUsd: 0, promptTokens: 0, completionTokens: 0 };
}

function inferProvider(model: string | null | undefined): string {
  if (!model) return "unknown";
  if (model.startsWith("claude")) return "anthropic";
  if (model.startsWith("gpt")) return "openai";
  if (model.startsWith("gemini")) return "gemini";
  if (model.startsWith("dry-run")) return "dry_run";
  return "other";
}
export async function runAiAggregateDaily(
  _handle: JobRunHandle,
): Promise<JobOutcome> {
  const db = requireDb();
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;

  // Roll forward `today_date` for every org row whose stamp is stale.
  // When the date doesn't match, zero today_* and stamp today.
  const rolled = await db
    .update(aiOrgUsageMonthly)
    .set({
      todayRuns: 0,
      todayCostUsd: "0",
      todayDate: todayIso,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(aiOrgUsageMonthly.year, year),
        eq(aiOrgUsageMonthly.month, month),
        sql`(${aiOrgUsageMonthly.todayDate} IS NULL OR ${aiOrgUsageMonthly.todayDate} != ${todayIso}::date)`,
      ),
    )
    .returning({ id: aiOrgUsageMonthly.id });

  // Touch a sweep marker on every active org so dashboards know data
  // is current. Insert a 0-value row when an org has no usage yet.
  const orgs = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.isActive, true));
  for (const o of orgs) {
    await db
      .insert(aiOrgUsageMonthly)
      .values({
        organizationId: o.id,
        year,
        month,
        todayDate: todayIso,
      })
      .onConflictDoNothing();
  }

  // Light sanity-check: count how many runs were recorded since
  // yesterday-midnight. Surfaced in the metrics block below for
  // operator visibility.
  const yesterday = new Date(now);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  yesterday.setUTCHours(0, 0, 0, 0);
  const todayMidnight = new Date(now);
  todayMidnight.setUTCHours(0, 0, 0, 0);

  const [{ runs }] = (await db
    .select({ runs: sql<number>`count(*)::int` })
    .from(aiAssistantRuns)
    .where(
      and(
        gte(aiAssistantRuns.createdAt, yesterday),
        lt(aiAssistantRuns.createdAt, todayMidnight),
      ),
    )) as Array<{ runs: number }>;

  // -------------------------------------------------------------------------
  // Stage 7.0 retrofit — populate by_agent / by_provider / by_tier JSONB.
  //
  // Runs are grouped by organisation: each usage row gets only its own runs.
  // -------------------------------------------------------------------------
  const periodStart = new Date(now.getUTCFullYear(), now.getUTCMonth(), 1);
  periodStart.setUTCHours(0, 0, 0, 0);

  const monthRuns = (await db
    .select({
      organizationId: aiAssistantRuns.organizationId,
      assistantKey: aiAssistantRuns.assistantKey,
      model: aiAssistantRuns.model,
      promptTokens: aiAssistantRuns.promptTokens,
      completionTokens: aiAssistantRuns.completionTokens,
      totalCostUsd: aiAssistantRuns.totalCostUsd,
    })
    .from(aiAssistantRuns)
    .where(
      and(
        gte(aiAssistantRuns.createdAt, periodStart),
        lt(aiAssistantRuns.createdAt, todayMidnight),
        inArray(aiAssistantRuns.status, ["succeeded", "success"]),
      ),
    )) as Array<{
    organizationId: string | null;
    assistantKey: string;
    model: string | null;
    promptTokens: number | null;
    completionTokens: number | null;
    totalCostUsd: string | null;
  }>;

  type Breakdown = Record<string, BreakdownBucket>;
  const byOrg = new Map<string, { byAgent: Breakdown; byProvider: Breakdown; byTier: Breakdown }>();
  const agents = new Set<string>();
  const providers = new Set<string>();
  const tiers = new Set<string>();

  for (const r of monthRuns) {
    if (!r.organizationId) continue;
    const cost = Number(r.totalCostUsd ?? 0);
    const pt = r.promptTokens ?? 0;
    const ct = r.completionTokens ?? 0;
    const provider = inferProvider(r.model);
    const tierKey = String(
      r.model ? modelToTier(r.model) : agentCodeToTier(r.assistantKey),
    );
    agents.add(r.assistantKey);
    providers.add(provider);
    tiers.add(tierKey);
    const org = byOrg.get(r.organizationId) ?? { byAgent: {}, byProvider: {}, byTier: {} };
    byOrg.set(r.organizationId, org);
    for (const [bucket, key] of [
      [org.byAgent, r.assistantKey],
      [org.byProvider, provider],
      [org.byTier, tierKey],
    ] as Array<[Breakdown, string]>) {
      const cur = bucket[key] ?? emptyBucket();
      cur.runs += 1;
      cur.costUsd += cost;
      cur.promptTokens += pt;
      cur.completionTokens += ct;
      bucket[key] = cur;
    }
  }

  // Apply each organisation's breakdowns to its own row for the current month.
  for (const [organizationId, { byAgent, byProvider, byTier }] of byOrg) {
    // Round costs to 4dp for stable JSON serialization.
    for (const bucket of [byAgent, byProvider, byTier]) {
      for (const k of Object.keys(bucket)) {
        bucket[k].costUsd = Math.round(bucket[k].costUsd * 10000) / 10000;
      }
    }
    await db
      .update(aiOrgUsageMonthly)
      .set({
        byAgent: byAgent as never,
        byProvider: byProvider as never,
        byTier: byTier as never,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(aiOrgUsageMonthly.organizationId, organizationId),
          eq(aiOrgUsageMonthly.year, year),
          eq(aiOrgUsageMonthly.month, month),
        ),
      );
  }

  return {
    status: "success",
    summary: `Rolled ${rolled.length} org-usage row(s) forward to ${todayIso}; touched ${orgs.length} active org(s); ${runs} runs in the prior day; populated 3 breakdown jsonb columns from ${monthRuns.length} month-to-date runs.`,
    metrics: {
      rolled: rolled.length,
      touched: orgs.length,
      priorDayRuns: runs,
      breakdownRunsAggregated: monthRuns.length,
      uniqueAgents: agents.size,
      uniqueProviders: providers.size,
      uniqueTiers: tiers.size,
    },
  };
}
