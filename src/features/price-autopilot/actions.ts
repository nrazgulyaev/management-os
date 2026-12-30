"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DB } from "@/lib/db/client";
import { pricingAiProposals, pricingAutopilotLog, pricingAutopilots, pricingCompetitorRates, pricingCompetitors, pricingScenarios } from "@/lib/db/schema/price-autopilot";
import { projects, villas } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { AuthorizationError, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import type { DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { lockPrices } from "@/features/calendar/nights";
import { enumerateStayNights } from "@/features/dynamic-pricing/quote-pure";
import { applyProposal, loadSettings, reviewPrices, undoProposal, whyNoAssistant } from "./assistant";
import { checkCompetitor, competitorKeyPresent } from "./competitors";
import { HORIZON_DAYS, loadPriceFacts } from "./facts";
import { releasePrices, runAutopilot } from "./run";
import { conditionsText, decideNight, effectText, scenarioSchema, type ScenarioDraft } from "./scenario";

type Outcome<T = object> = ({ ok: true } & T) | { ok: false; error: string };
interface Who {
  db: DB;
  organizationId: string;
  userId: string | null;
}

async function run<I, T>(permission: string, schema: z.ZodType<I>, input: unknown, fn: (input: I, who: Who) => Promise<Outcome<T>>): Promise<Outcome<T>> {
  try {
    const ctx = await requirePermission(permission);
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the values." };
    const db = getDb();
    if (!db) return { ok: false, error: "Database is not configured." };
    const out = await fn(parsed.data, { db, organizationId: await requireOrgId(), userId: ctx.appUser?.id ?? null });
    for (const path of ["/dashboard/pricing", "/dashboard/pricing/autopilot", "/dashboard/bookings/calendar"]) revalidatePath(path);
    return out;
  } catch (err) {
    if (err instanceof AuthorizationError) return { ok: false, error: "Your role does not allow this." };
    throw err;
  }
}

const id = z.string().uuid();
const audit = (who: Who, action: string, entityId: string, after: Record<string, unknown>) =>
  recordAuditEvent({ actorUserId: who.userId, action, entityType: "price_autopilot", entityId, after });
const log = (tx: DbExecutor, who: Who, kind: "scenario" | "settings", summary: string) =>
  tx.insert(pricingAutopilotLog).values({ organizationId: who.organizationId, kind, summary, actorUserId: who.userId });

const MODE_TEXT = { off: "Switched off, prices are back to the rules", suggest: "Switched to suggestions only", auto: "Switched to automatic" };

export async function setModeAction(input: unknown) {
  return run("dynamic_pricing.manage", z.object({ mode: z.enum(["off", "suggest", "auto"]) }), input, async ({ mode }, who) => {
    const owned = await ownVillas(who);
    await who.db.transaction(async (tx) => {
      // The same lock as a running pass, so it cannot put prices back after this.
      await lockPrices(tx, owned);
      await tx
        .insert(pricingAutopilots)
        .values({ organizationId: who.organizationId, mode, updatedBy: who.userId })
        .onConflictDoUpdate({ target: pricingAutopilots.organizationId, set: { mode, updatedBy: who.userId, updatedAt: new Date() } });
      if (mode !== "auto") await releasePrices(tx, who.organizationId);
      await log(tx, who, "settings", MODE_TEXT[mode]);
    });
    await audit(who, "price_autopilot.mode", who.organizationId, { mode });
    if (mode !== "off") await runAutopilot(who.organizationId);
    return { ok: true };
  });
}

const settingsSchema = z
  .object({
    maxChange: z.number().int().min(1).max(60),
    maxDaily: z.number().int().min(1).max(60),
    aiApplies: z.boolean(),
    aiEveryHours: z.number().int().min(1).max(168),
    instructions: z.string().trim().max(6000, "That is too long. Keep it under 6,000 characters."),
  })
  .refine((s) => s.maxDaily <= s.maxChange, "The change per day cannot be larger than the whole change.");

export async function saveSettingsAction(input: unknown) {
  return run("dynamic_pricing.manage", settingsSchema, input, async (s, who) => {
    const before = await loadSettings(who.db, who.organizationId);
    await who.db
      .insert(pricingAutopilots)
      .values({ organizationId: who.organizationId, ...s, updatedBy: who.userId })
      .onConflictDoUpdate({ target: pricingAutopilots.organizationId, set: { ...s, updatedBy: who.userId, updatedAt: new Date() } });
    const said = [
      before.maxChange !== s.maxChange || before.maxDaily !== s.maxDaily ? `Limits: ${s.maxChange}% from the rules, ${s.maxDaily}% a day` : null,
      before.aiApplies !== s.aiApplies ? (s.aiApplies ? "The assistant may apply its own edits" : "The assistant asks before every edit") : null,
      before.aiEveryHours !== s.aiEveryHours ? `Review every ${s.aiEveryHours} hours` : null,
      before.instructions !== s.instructions ? "Instructions for the assistant changed" : null,
    ].filter(Boolean);
    if (said.length > 0) {
      await log(who.db, who, "settings", said.join(". "));
      await audit(who, "price_autopilot.settings", who.organizationId, { ...s, instructions: undefined });
    }
    if (before.maxChange !== s.maxChange || before.maxDaily !== s.maxDaily) await runAutopilot(who.organizationId);
    return { ok: true };
  });
}

async function ownVillas(who: Who, only?: string[]): Promise<string[]> {
  const rows = await who.db
    .select({ id: villas.id })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(projects.organizationId, who.organizationId), only ? inArray(villas.id, only) : undefined));
  return rows.map((r) => r.id);
}

const allOwned = async (who: Who, ids: string[] | null) => ids === null || (await ownVillas(who, ids)).length === new Set(ids).size;
const inWords = (s: ScenarioDraft) => `${conditionsText(s.conditions).toLowerCase()}, ${effectText(s.effect)}`;

export async function saveScenarioAction(input: unknown) {
  return run("dynamic_pricing.write", z.object({ id: id.nullable(), scenario: scenarioSchema }), input, async ({ id: scenarioId, scenario }, who) => {
    if (!(await allOwned(who, scenario.villaIds))) return { ok: false, error: "Villa not found." };
    if (scenarioId) {
      const [row] = await who.db
        .update(pricingScenarios)
        .set({ ...scenario, updatedAt: new Date() })
        .where(and(eq(pricingScenarios.id, scenarioId), eq(pricingScenarios.organizationId, who.organizationId), isNull(pricingScenarios.archivedAt)))
        .returning({ id: pricingScenarios.id });
      if (!row) return { ok: false, error: "This scenario no longer exists." };
    } else {
      await who.db.insert(pricingScenarios).values({ ...scenario, organizationId: who.organizationId, createdBy: who.userId });
    }
    await log(who.db, who, "scenario", `${scenarioId ? `"${scenario.name}" changed` : `New scenario "${scenario.name}"`}: ${inWords(scenario)}`);
    await audit(who, scenarioId ? "price_scenario.update" : "price_scenario.create", scenarioId ?? who.organizationId, { scenario });
    await runAutopilot(who.organizationId);
    return { ok: true };
  });
}

export async function setScenarioAction(input: unknown) {
  return run("dynamic_pricing.write", z.object({ id, to: z.enum(["on", "off", "removed"]) }), input, async ({ id: scenarioId, to }, who) => {
    const [row] = await who.db
      .update(pricingScenarios)
      .set({ isOn: to === "on", updatedAt: new Date(), archivedAt: to === "removed" ? new Date() : null })
      .where(and(eq(pricingScenarios.id, scenarioId), eq(pricingScenarios.organizationId, who.organizationId), isNull(pricingScenarios.archivedAt)))
      .returning({ name: pricingScenarios.name });
    if (!row) return { ok: false, error: "This scenario no longer exists." };
    await log(who.db, who, "scenario", `"${row.name}" ${to === "on" ? "switched on" : to === "off" ? "paused" : "removed"}`);
    await audit(who, "price_scenario.state", scenarioId, { to });
    await runAutopilot(who.organizationId);
    return { ok: true };
  });
}

export interface ScenarioPreview {
  nights: number;
  villas: number;
  /** The dearest and cheapest examples would say little; the first few nights say what happens. */
  examples: { villa: string; date: string; from: number; to: number; currency: string }[];
  note: string | null;
}

/** What a scenario would do right now, on its own. Reads only. */
export async function previewScenarioAction(input: unknown): Promise<Outcome<{ preview: ScenarioPreview }>> {
  return run<ScenarioDraft, { preview: ScenarioPreview }>("dynamic_pricing.write", scenarioSchema, input, async (scenario, who) => {
    if (!(await allOwned(who, scenario.villaIds))) return { ok: false, error: "Villa not found." };
    const [facts, settings] = await Promise.all([loadPriceFacts(who.db, who.organizationId), loadSettings(who.db, who.organizationId)]);
    const limits = { maxChange: settings.maxChange, maxDaily: 1000 };
    const preview: ScenarioPreview = { nights: 0, villas: 0, examples: [], note: null };
    let cut = false;
    for (const v of facts.villas) {
      if (scenario.villaIds && !scenario.villaIds.includes(v.villa.id)) continue;
      const moves = new Map(v.free.flatMap((n) => {
        const m = decideNight(n, [{ ...scenario, id: "preview" }], limits, 0);
        cut ||= m.held === "total";
        return m.percent === 0 && m.minStay === null ? [] : [[n.date, m] as const];
      }));
      if (moves.size === 0) continue;
      preview.nights += moves.size;
      preview.villas += 1;
      const first = v.free.find((n) => moves.has(n.date))!;
      if (preview.examples.length < 3) {
        preview.examples.push({ villa: v.villa.name, date: first.date, from: Number(first.ruleMinor), to: Number(v.priceWith(moves).get(first.date)), currency: v.currency });
      }
    }
    const needsMarket = scenario.conditions.market || (scenario.effect.price && "market" in scenario.effect.price);
    if (needsMarket && !facts.villas.some((v) => v.free.some((n) => n.marketMinor !== null))) preview.note = "There are no competitor prices yet, so this scenario waits for them.";
    else if (cut) preview.note = `Cut to your limit of ${settings.maxChange}%.`;
    return { ok: true, preview };
  });
}

export async function askAssistantAction(input: unknown) {
  return run("dynamic_pricing.write", z.object({ request: z.string().trim().min(3, "Say what you want.").max(3000) }), input, async ({ request }, who) => {
    const r = await reviewPrices(who.organizationId, { request, userId: who.userId });
    return r.ok ? { ok: true } : r;
  });
}

export async function decideProposalAction(input: unknown) {
  return run("dynamic_pricing.write", z.object({ id, to: z.enum(["apply", "decline", "undo"]) }), input, async ({ id: proposalId, to }, who) => {
    const problem = await who.db.transaction(async (tx) => {
      if (to === "apply") return applyProposal(tx, who.organizationId, proposalId, who.userId);
      if (to === "undo") return undoProposal(tx, who.organizationId, proposalId, who.userId);
      const done = await tx
        .update(pricingAiProposals)
        .set({ status: "declined", decidedBy: who.userId, decidedAt: new Date() })
        .where(and(eq(pricingAiProposals.id, proposalId), eq(pricingAiProposals.organizationId, who.organizationId), eq(pricingAiProposals.status, "open")))
        .returning({ id: pricingAiProposals.id });
      return done.length > 0 ? null : "This proposal is no longer open.";
    });
    if (problem) return { ok: false, error: problem };
    await audit(who, "price_proposal.decide", proposalId, { to });
    if (to !== "decline") await runAutopilot(who.organizationId);
    return { ok: true };
  });
}

const competitorSchema = z.object({
  name: z.string().trim().min(2, "Give the villa a name.").max(100),
  /** A link to the listing, or its number. */
  link: z.string().trim().max(500),
  bedrooms: z.number().int().min(0).max(50).nullable(),
  villaIds: z.array(id).min(1, "Choose at least one villa.").max(500).nullable(),
});

export async function addCompetitorAction(input: unknown): Promise<Outcome<{ warning: string | null }>> {
  return run<z.infer<typeof competitorSchema>, { warning: string | null }>("dynamic_pricing.write", competitorSchema, input, async (c, who) => {
    if (!(await allOwned(who, c.villaIds))) return { ok: false, error: "Villa not found." };
    const url = /^https:\/\//.test(c.link) ? c.link : null;
    if (c.link && !url && !/^\d{4,25}$/.test(c.link)) return { ok: false, error: "Paste a link that starts with https://, or the number of the listing." };
    const listingId = /^\d+$/.test(c.link) ? c.link : (/^https:\/\/(?:[a-z-]+\.)*airbnb\.[a-z.]+\/(?:rooms|h)\/(?:plus\/)?(\d{4,25})/.exec(c.link)?.[1] ?? null);
    const [row] = await who.db
      .insert(pricingCompetitors)
      .values({ organizationId: who.organizationId, name: c.name, url, listingId, bedrooms: c.bedrooms, villaIds: c.villaIds, createdBy: who.userId })
      .returning();
    await audit(who, "price_competitor.create", row!.id, { name: c.name });
    const warning = listingId && competitorKeyPresent() ? await checkCompetitor(who.db, row!) : null;
    if (listingId && warning === null) await runAutopilot(who.organizationId);
    return { ok: true, warning };
  });
}

const ownCompetitor = (who: Who, competitorId: string) =>
  and(eq(pricingCompetitors.id, competitorId), eq(pricingCompetitors.organizationId, who.organizationId), isNull(pricingCompetitors.archivedAt));

export async function removeCompetitorAction(input: unknown) {
  return run("dynamic_pricing.write", z.object({ id }), input, async ({ id: competitorId }, who) => {
    const gone = await who.db.update(pricingCompetitors).set({ archivedAt: new Date() }).where(ownCompetitor(who, competitorId)).returning({ id: pricingCompetitors.id });
    if (gone.length === 0) return { ok: false, error: "This villa is no longer on the list." };
    await audit(who, "price_competitor.remove", competitorId, {});
    await runAutopilot(who.organizationId);
    return { ok: true };
  });
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the dates.");
const ratesSchema = z
  .object({ id, from: day, to: day, price: z.number().positive("Enter the price.").max(10_000_000_000), currency: z.string().regex(/^[A-Z]{3}$/) })
  .refine((r) => r.from <= r.to, "The last night is before the first.");

export async function typeCompetitorRatesAction(input: unknown): Promise<Outcome<{ nights: number }>> {
  return run<z.infer<typeof ratesSchema>, { nights: number }>("dynamic_pricing.write", ratesSchema, input, async (r, who) => {
    const [own] = await who.db.select({ id: pricingCompetitors.id }).from(pricingCompetitors).where(ownCompetitor(who, r.id));
    if (!own) return { ok: false, error: "This villa is no longer on the list." };
    const today = baliDate();
    const last = addDaysIso(today, HORIZON_DAYS);
    const end = addDaysIso(r.to, 1);
    const nights = enumerateStayNights(r.from < today ? today : r.from, end > last ? last : end);
    if (nights.length === 0) return { ok: false, error: "Choose nights from today to half a year ahead." };
    await who.db
      .insert(pricingCompetitorRates)
      .values(nights.map((d) => ({ competitorId: r.id, organizationId: who.organizationId, stayDate: d, priceMinor: BigInt(Math.round(r.price * 100)), currency: r.currency, source: "typed" as const })))
      .onConflictDoUpdate({
        target: [pricingCompetitorRates.competitorId, pricingCompetitorRates.stayDate],
        set: { priceMinor: sql`excluded.price_minor`, currency: sql`excluded.currency`, source: sql`excluded.source`, seenAt: sql`now()` },
      });
    await runAutopilot(who.organizationId);
    return { ok: true, nights: nights.length };
  });
}

/** A review now, without waiting for its hour. */
export async function reviewNowAction() {
  return run("dynamic_pricing.write", z.undefined(), undefined, async (_, who) => {
    const blocked = await whyNoAssistant(who.organizationId);
    if (blocked) return { ok: false, error: blocked };
    const r = await reviewPrices(who.organizationId, { userId: who.userId });
    if (r.ok) await who.db.update(pricingAutopilots).set({ lastAiAt: new Date() }).where(eq(pricingAutopilots.organizationId, who.organizationId));
    return r.ok ? { ok: true } : r;
  });
}
