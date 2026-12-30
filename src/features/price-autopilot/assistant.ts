import "server-only";

import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, type DB } from "@/lib/db/client";
import { aiExecute } from "@/lib/ai/execute";
import {
  pricingAiNotes,
  pricingAiProposals,
  pricingAutopilotLog,
  pricingAutopilots,
  pricingScenarios,
  type PricingAutopilot,
  type PricingScenario,
} from "@/lib/db/schema/price-autopilot";
import { resolveAgentReadiness } from "@/features/ai-agents/agent-readiness";
import type { DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso } from "@/features/availability/villa-availability";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { PRICING_ASSISTANT, readAnswer, SYSTEM_PROMPT } from "./assistant-pure";
import { checkDueCompetitors } from "./competitors";
import { loadPriceFacts } from "./facts";
import { loadPickup, loadScenarioResults } from "./results";
import { listScenarios, runAutopilot } from "./run";
import { conditionsText, effectText, type ScenarioDraft } from "./scenario";

/**
 * The pricing assistant: reads the scenarios, their results, how full the villas
 * are and what competitors ask, then proposes edits of the scenarios. It sees no
 * guest data. Prices are changed only by the scenarios, never by the model.
 */

export const draftOf = (s: PricingScenario): ScenarioDraft => ({ name: s.name, villaIds: s.villaIds, conditions: s.conditions, effect: s.effect });

export const NO_SETTINGS: Omit<PricingAutopilot, "organizationId" | "updatedAt"> = {
  mode: "off", maxChange: 25, maxDaily: 10, aiApplies: false, aiEveryHours: 6, instructions: "", lastRunAt: null, lastRunNote: null, lastAiAt: null, updatedBy: null,
};

export async function loadSettings(db: DB, organizationId: string): Promise<typeof NO_SETTINGS> {
  const [row] = await db.select().from(pricingAutopilots).where(eq(pricingAutopilots.organizationId, organizationId));
  return row ?? NO_SETTINGS;
}

const NOT_READY: Record<string, string> = {
  dry_run: "The AI service is in test mode, so the assistant cannot answer.",
  no_key: "No AI key is connected, so the assistant cannot answer. Scenarios work without it.",
  not_in_plan: "Your plan does not include AI assistants.",
  off: "The pricing assistant is switched off in AI settings.",
};

/** Null when the assistant can work. */
export async function whyNoAssistant(organizationId: string): Promise<string | null> {
  const status = (await resolveAgentReadiness(organizationId, [PRICING_ASSISTANT])).get(PRICING_ASSISTANT)!.status;
  return status === "live" ? null : (NOT_READY[status] ?? "The assistant is not available.");
}

const major = (minor: bigint | number) => Math.round(Number(minor) / 100);
const mean = (list: number[]) => (list.length === 0 ? null : Math.round(list.reduce((a, b) => a + b, 0) / list.length));

/** Everything the model is shown, as plain data. */
export async function assistantBrief(db: DB, organizationId: string, request: string | null, now: Date) {
  const settings = await loadSettings(db, organizationId);
  const [facts, scenarios, pickup, decided] = await Promise.all([
    loadPriceFacts(db, organizationId, now),
    listScenarios(db, organizationId),
    loadPickup(db, organizationId, 28, now),
    db
      .select({ action: pricingAiProposals.action, scenario: pricingAiProposals.scenario, status: pricingAiProposals.status, at: pricingAiProposals.decidedAt, why: pricingAiProposals.why })
      .from(pricingAiProposals)
      .where(and(eq(pricingAiProposals.organizationId, organizationId), inArray(pricingAiProposals.status, ["applied", "declined", "undone"])))
      .orderBy(desc(pricingAiProposals.decidedAt))
      .limit(20),
  ]);
  const results = await loadScenarioResults(db, organizationId, facts.today);
  const villaKeys = new Map(facts.villas.map((v, i) => [`V${i + 1}`, v.villa.id]));
  const scenarioKeys = new Map(scenarios.map((s, i) => [`S${i + 1}`, s.id]));
  const keyOf = new Map([...villaKeys].map(([k, id]) => [id, k]));
  const asShown = (s: ScenarioDraft) => ({ name: s.name, villas: s.villaIds?.map((id) => keyOf.get(id) ?? "gone") ?? null, conditions: s.conditions, effect: s.effect });

  const span = (from: number, to: number) => {
    const a = addDaysIso(facts.today, from);
    const b = addDaysIso(facts.today, to);
    return (d: string) => d >= a && d < b;
  };
  const brief = {
    today: facts.today,
    instructions: settings.instructions || null,
    request,
    limits: { furthest_from_rules_percent: settings.maxChange, most_per_day_percent: settings.maxDaily, mode: settings.mode },
    villas: facts.villas.map((v, i) => {
      const part = (from: number, to: number) => {
        const inside = span(from, to);
        const free = v.free.filter((n) => inside(n.date));
        const taken = [...v.taken].filter(inside).length;
        return {
          free_nights: free.length,
          taken_nights: taken,
          price_by_rules: mean(free.map((n) => major(n.ruleMinor))),
          competitors_middle: mean(free.flatMap((n) => (n.marketMinor === null ? [] : [major(n.marketMinor)]))),
        };
      };
      return {
        key: `V${i + 1}`,
        name: v.villa.name,
        project: v.villa.project,
        bedrooms: v.villa.bedrooms,
        currency: v.currency,
        lowest_price_set: v.hasFloor,
        days_since_last_booking: v.free[0]?.quiet ?? null,
        nights_priced_by_hand: v.typed.size,
        next_14_days: part(0, 14),
        days_15_to_45: part(14, 45),
        days_46_to_90: part(45, 90),
        days_91_to_180: part(90, 180),
        short_gaps: [...new Set(v.free.filter((n) => n.firstOfGap && n.gap !== null && n.gap <= 3).map((n) => `${n.date}: ${n.gap}`))].slice(0, 12),
      };
    }),
    all_villas_by_week: Array.from({ length: 16 }, (_, w) => {
      const inside = span(w * 7, w * 7 + 7);
      const free = facts.villas.flatMap((v) => v.free.filter((n) => inside(n.date)));
      const taken = facts.villas.reduce((n, v) => n + [...v.taken].filter(inside).length, 0);
      return { from: addDaysIso(facts.today, w * 7), free: free.length, taken };
    }),
    scenarios: scenarios.map((s, i) => {
      const r = results.get(s.id);
      return {
        key: `S${i + 1}`,
        on: s.isOn,
        since: s.updatedAt.toISOString().slice(0, 10),
        ...asShown(draftOf(s)),
        results: { nights_changed_now: r?.now ?? 0, nights_sold: r?.sold ?? 0, average_change_percent: r?.avgPercent == null ? null : Math.round(r.avgPercent), money: r?.money.map((m) => ({ currency: m.currency, paid: major(m.paidMinor), against_price_by_rules: major(m.versusRulesMinor) })) ?? [] },
      };
    }),
    bookings_taken: pickup && {
      currency: pickup.currency,
      last_28_days: { nights: pickup.last.nights, average_night: pickup.last.averageMinor === null ? null : major(pickup.last.averageMinor) },
      previous_28_days: { nights: pickup.before.nights, average_night: pickup.before.averageMinor === null ? null : major(pickup.before.averageMinor) },
    },
    earlier_proposals: decided.map((d) => ({ action: d.action, scenario: d.scenario && asShown(d.scenario), why: d.why, company_decided: d.status, on: d.at?.toISOString().slice(0, 10) })),
  };
  return { brief, villaKeys, scenarioKeys, settings };
}

export type ReviewOutcome = { ok: true; noteId: string; applied: number } | { ok: false; error: string };

/** One review, by schedule (no request) or because a person asked. */
export async function reviewPrices(organizationId: string, opts: { request?: string; userId?: string | null; now?: Date } = {}): Promise<ReviewOutcome> {
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const blocked = await whyNoAssistant(organizationId);
  if (blocked) return { ok: false, error: blocked };
  const now = opts.now ?? new Date();
  const request = opts.request ?? null;
  const { brief, villaKeys, scenarioKeys, settings } = await assistantBrief(db, organizationId, request, now);
  if (brief.villas.length === 0) return { ok: false, error: "No villa has price rules yet, so there is nothing to review." };

  const exec = await aiExecute({
    organizationId,
    assistantKey: PRICING_ASSISTANT,
    runType: request === null ? "scheduled" : "manual",
    triggeredByUserId: opts.userId ?? null,
    inputSummary: request === null ? "Price review" : "Price request",
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: JSON.stringify(brief) },
    ],
    maxTokens: 3000,
    temperature: 0.2,
    timeoutMs: 90_000,
  });
  if (!exec.ok) return { ok: false, error: exec.reason === "provider_error" ? "The AI service did not answer. Try again in a few minutes." : exec.message };
  let answer: ReturnType<typeof readAnswer>;
  try {
    answer = readAnswer(exec.response.content, { villas: villaKeys, scenarios: scenarioKeys });
  } catch {
    return { ok: false, error: "The assistant's answer could not be read. Try again." };
  }

  // A person who asked for something looks at it before it works.
  const applyNow = request === null && settings.aiApplies && settings.mode !== "off";
  const applied = await db.transaction(async (tx) => {
    if (request === null) {
      await tx
        .update(pricingAiProposals)
        .set({ status: "replaced", decidedAt: now })
        .where(and(eq(pricingAiProposals.organizationId, organizationId), eq(pricingAiProposals.status, "open")));
    }
    const [note] = await tx
      .insert(pricingAiNotes)
      .values({ organizationId, request, summary: answer.summary, findings: answer.findings, createdBy: opts.userId ?? null, createdAt: now })
      .returning({ id: pricingAiNotes.id });
    let count = 0;
    for (const [i, p] of answer.proposals.entries()) {
      const [row] = await tx.insert(pricingAiProposals).values({ ...p, noteId: note!.id, organizationId, createdAt: new Date(now.getTime() + i) }).returning({ id: pricingAiProposals.id });
      if (applyNow && (await applyProposal(tx, organizationId, row!.id, null)) === null) count++;
    }
    return { noteId: note!.id, count };
  });
  if (applied.count > 0) await runAutopilot(organizationId);
  return { ok: true, noteId: applied.noteId, applied: applied.count };
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b);
/** Text of a value that does not depend on the order of its keys: jsonb changes it. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join()}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${k}:${stable(x)}`).join()}}`;
  return JSON.stringify(v) ?? "null";
}

async function lockProposal(tx: DbExecutor, organizationId: string, id: string) {
  const [p] = await tx.select().from(pricingAiProposals).where(and(eq(pricingAiProposals.id, id), eq(pricingAiProposals.organizationId, organizationId))).for("update");
  if (!p) return null;
  const [s] = p.scenarioId
    ? await tx.select().from(pricingScenarios).where(and(eq(pricingScenarios.id, p.scenarioId), eq(pricingScenarios.organizationId, organizationId))).for("update")
    : [];
  return { p, s: s && !s.archivedAt ? s : null };
}

/** Puts a proposed edit in place. Returns what stands in the way, or null. */
export async function applyProposal(tx: DbExecutor, organizationId: string, id: string, userId: string | null): Promise<string | null> {
  const found = await lockProposal(tx, organizationId, id);
  if (!found || found.p.status !== "open") return "This proposal is no longer open.";
  const { p, s } = found;
  if (p.action !== "create" && !s) return "The scenario has been removed.";
  let scenarioId = p.scenarioId;
  if (p.action === "create") {
    const [row] = await tx.insert(pricingScenarios).values({ ...p.scenario!, organizationId, source: "ai", createdBy: userId }).returning({ id: pricingScenarios.id });
    scenarioId = row!.id;
  } else {
    await tx
      .update(pricingScenarios)
      .set(p.action === "pause" ? { isOn: false, updatedAt: new Date() } : { ...p.scenario!, isOn: true, updatedAt: new Date() })
      .where(eq(pricingScenarios.id, s!.id));
  }
  await tx
    .update(pricingAiProposals)
    .set({ status: "applied", scenarioId, before: s ? { ...draftOf(s), isOn: s.isOn } : null, decidedBy: userId, decidedAt: new Date() })
    .where(eq(pricingAiProposals.id, id));
  const name = p.scenario?.name ?? s!.name;
  const what = p.action === "create" ? `New scenario "${name}"` : p.action === "pause" ? `"${name}" paused` : `"${name}" changed`;
  await tx.insert(pricingAutopilotLog).values({
    organizationId,
    kind: "scenario",
    summary: p.scenario ? `${what}: ${conditionsText(p.scenario.conditions).toLowerCase()}, ${effectText(p.scenario.effect)}` : what,
    byAi: true,
    actorUserId: userId,
  });
  return null;
}

/** Takes an applied edit back, unless the scenario was edited since. */
export async function undoProposal(tx: DbExecutor, organizationId: string, id: string, userId: string | null): Promise<string | null> {
  const found = await lockProposal(tx, organizationId, id);
  if (!found || found.p.status !== "applied") return "There is nothing to undo.";
  const { p, s } = found;
  if (!s) return "The scenario has been removed.";
  const untouched = p.action === "pause" ? !s.isOn && same(draftOf(s), draftOnly(p.before!)) : s.isOn && same(draftOf(s), p.scenario);
  if (!untouched) return "The scenario has been changed since. Edit it by hand.";
  if (p.action === "create") await tx.update(pricingScenarios).set({ archivedAt: new Date(), isOn: false }).where(eq(pricingScenarios.id, s.id));
  else await tx.update(pricingScenarios).set({ ...p.before!, updatedAt: new Date() }).where(eq(pricingScenarios.id, s.id));
  await tx.update(pricingAiProposals).set({ status: "undone", decidedBy: userId, decidedAt: new Date() }).where(eq(pricingAiProposals.id, id));
  await tx.insert(pricingAutopilotLog).values({ organizationId, kind: "scenario", summary: `Assistant's edit of "${s.name}" undone`, actorUserId: userId });
  return null;
}

const draftOnly = ({ name, villaIds, conditions, effect }: ScenarioDraft): ScenarioDraft => ({ name, villaIds, conditions, effect });

/** Competitor prices once a day, a review every few hours. */
export async function runPriceReviewJob(_handle: JobRunHandle, organizationId: string): Promise<JobOutcome> {
  const db = getDb();
  if (!db) return { status: "skipped", summary: "Database is not configured.", metrics: {} };
  const settings = await loadSettings(db, organizationId);
  if (settings.mode === "off") return { status: "success", summary: "Off.", metrics: {} };
  const read = await checkDueCompetitors(db, organizationId);
  let reviewed = 0;
  let summary = `${read} competitors read.`;
  if ((await whyNoAssistant(organizationId)) === null) {
    // Claimed before the call, so a failed review waits for its next turn instead of costing money every few minutes.
    const claimed = await db
      .update(pricingAutopilots)
      .set({ lastAiAt: new Date() })
      .where(
        and(
          eq(pricingAutopilots.organizationId, organizationId),
          or(isNull(pricingAutopilots.lastAiAt), lt(pricingAutopilots.lastAiAt, sql`now() - make_interval(hours => ${pricingAutopilots.aiEveryHours}::int) + interval '1 minute'`)),
        ),
      )
      .returning({ id: pricingAutopilots.organizationId });
    if (claimed.length > 0) {
      const r = await reviewPrices(organizationId);
      if (!r.ok) return { status: "failed", summary: r.error, metrics: { competitorsRead: read }, error: r.error };
      reviewed = 1;
      summary += ` Prices reviewed, ${r.applied} edits applied.`;
    }
  }
  return { status: "success", summary, metrics: { competitorsRead: read, reviews: reviewed } };
}
