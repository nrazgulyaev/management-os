import "server-only";

import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { pricingAiNotes, pricingAiProposals, pricingAutopilotLog, pricingCompetitorRates, pricingCompetitors, villaPriceMoves } from "@/lib/db/schema/price-autopilot";
import { appUsers } from "@/lib/db/schema/identity";
import { formatMoneyMinor } from "@/lib/money";
import { loadSettings, whyNoAssistant } from "./assistant";
import { competitorKeyPresent } from "./competitors";
import { loadPriceFacts } from "./facts";
import { loadPickup, loadScenarioResults } from "./results";
import { listScenarios } from "./run";
import { conditionsText, effectText, type ScenarioDraft } from "./scenario";

/** Everything the autopilot page shows. Plain values: the page hands them to client components. */

export interface CurveNight {
  date: string;
  /** Direct price by the rules, and with the scenarios. In whole units of money. */
  rule: number;
  price: number;
  market: number | null;
  taken: boolean;
  typed: boolean;
  why: string | null;
}

const CURVE_DAYS = 90;
const inWords = (s: Pick<ScenarioDraft, "conditions" | "effect">) => `${conditionsText(s.conditions)}: ${effectText(s.effect)}`;
const whole = (minor: bigint | number) => Number(minor) / 100;

export async function loadAutopilotPage(organizationId: string, villaId: string | undefined) {
  const db = requireDb();
  const mine = eq(villaPriceMoves.organizationId, organizationId);
  const [settings, facts, scenarios, notes, competitors, changes, blocked, pickup] = await Promise.all([
    loadSettings(db, organizationId),
    loadPriceFacts(db, organizationId),
    listScenarios(db, organizationId),
    db.select().from(pricingAiNotes).where(eq(pricingAiNotes.organizationId, organizationId)).orderBy(desc(pricingAiNotes.createdAt)).limit(5),
    db.select().from(pricingCompetitors).where(and(eq(pricingCompetitors.organizationId, organizationId), isNull(pricingCompetitors.archivedAt))).orderBy(asc(pricingCompetitors.createdAt)),
    db
      .select({ id: pricingAutopilotLog.id, kind: pricingAutopilotLog.kind, summary: pricingAutopilotLog.summary, byAi: pricingAutopilotLog.byAi, by: appUsers.fullName, at: pricingAutopilotLog.createdAt })
      .from(pricingAutopilotLog)
      .leftJoin(appUsers, eq(appUsers.id, pricingAutopilotLog.actorUserId))
      .where(eq(pricingAutopilotLog.organizationId, organizationId))
      .orderBy(desc(pricingAutopilotLog.createdAt))
      .limit(12),
    whyNoAssistant(organizationId),
    loadPickup(db, organizationId, 28),
  ]);
  const { today } = facts;
  const [results, moves, proposals, rates] = await Promise.all([
    loadScenarioResults(db, organizationId, today),
    db.select().from(villaPriceMoves).where(and(mine, gte(villaPriceMoves.stayDate, today))),
    notes.length === 0
      ? []
      : db.select().from(pricingAiProposals).where(and(eq(pricingAiProposals.organizationId, organizationId), inArray(pricingAiProposals.noteId, notes.map((n) => n.id)))).orderBy(asc(pricingAiProposals.createdAt)),
    db
      .select({ id: pricingCompetitorRates.competitorId, currency: pricingCompetitorRates.currency, nights: sql<number>`count(*)::int`, average: sql<number>`avg(${pricingCompetitorRates.priceMinor})::float`, seen: sql<string>`max(${pricingCompetitorRates.seenAt})` })
      .from(pricingCompetitorRates)
      .where(and(eq(pricingCompetitorRates.organizationId, organizationId), gte(pricingCompetitorRates.stayDate, today)))
      .groupBy(pricingCompetitorRates.competitorId, pricingCompetitorRates.currency),
  ]);

  const names = new Map(facts.villas.map((v) => [v.villa.id, v.villa.name]));
  const scenarioNames = new Map(scenarios.map((s) => [s.id, s.name]));
  const freeMoves = moves.filter((m) => m.state !== "kept" && facts.villas.some((v) => v.villa.id === m.villaId && !v.taken.has(m.stayDate)));
  const moved = freeMoves.filter((m) => m.percent !== 0);
  const villaMost = [...moved.reduce((n, m) => n.set(m.villaId, (n.get(m.villaId) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])[0]?.[0];
  const chosen = facts.villas.find((v) => v.villa.id === villaId) ?? facts.villas.find((v) => v.villa.id === villaMost) ?? facts.villas[0];

  let curve: CurveNight[] = [];
  if (chosen) {
    const byDate = new Map(moves.filter((m) => m.villaId === chosen.villa.id && m.state !== "kept").map((m) => [m.stayDate, m]));
    const free = new Map(chosen.free.map((n) => [n.date, n]));
    const rules = chosen.priceWith(new Map());
    curve = [...rules].slice(0, CURVE_DAYS).map(([date, rule]) => {
      const m = free.has(date) ? byDate.get(date) : undefined;
      return {
        date,
        rule: whole(rule),
        price: m ? whole(m.priceMinor) : whole(rule),
        market: free.get(date)?.marketMinor == null ? null : whole(free.get(date)!.marketMinor!),
        taken: chosen.taken.has(date),
        typed: chosen.typed.has(date),
        why: m ? m.reasons.map((r) => r.name).join(" and ") + (m.held === "total" ? ", held at the limit" : m.held === "daily" ? ", moving a step a day" : "") : null,
      };
    });
  }

  return {
    today,
    settings,
    blocked,
    pickup,
    canReadCompetitors: competitorKeyPresent(),
    villas: facts.villas.map((v) => ({ id: v.villa.id, name: v.villa.name, project: v.villa.project, currency: v.currency })),
    noFloor: facts.villas.filter((v) => !v.hasFloor).map((v) => v.villa.name),
    withoutRules: facts.withoutRules,
    moved: {
      nights: moved.length,
      free: facts.villas.reduce((n, v) => n + v.free.length, 0),
      average: moved.length === 0 ? null : moved.reduce((n, m) => n + m.percent, 0) / moved.length,
      up: moved.filter((m) => m.percent > 0).length,
      gaps: freeMoves.filter((m) => m.minStay !== null).length,
    },
    curve: chosen ? { villaId: chosen.villa.id, currency: chosen.currency, nights: curve } : null,
    scenarios: scenarios.map((s) => {
      const r = results.get(s.id);
      return {
        id: s.id,
        isOn: s.isOn,
        byAi: s.source === "ai",
        draft: { name: s.name, villaIds: s.villaIds, conditions: s.conditions, effect: s.effect } as ScenarioDraft,
        villas: s.villaIds === null ? null : s.villaIds.map((v) => names.get(v)).filter((n) => n !== undefined),
        now: r?.now ?? 0,
        sold: r?.sold ?? 0,
        paid: r?.money.filter((m) => m.paidMinor > 0).map((m) => formatMoneyMinor(Math.round(m.paidMinor), m.currency, { compact: true })) ?? [],
        versus: r?.money.filter((m) => m.versusRulesMinor !== 0).map((m) => formatMoneyMinor(Math.round(m.versusRulesMinor), m.currency, { signDisplay: "always", compact: true })) ?? [],
      };
    }),
    notes: notes.map((n) => ({
      id: n.id,
      request: n.request,
      summary: n.summary,
      findings: n.findings,
      at: n.createdAt.toISOString(),
      proposals: proposals
        .filter((p) => p.noteId === n.id)
        .map((p) => {
          const was = p.before ?? (p.status === "open" ? scenarios.find((s) => s.id === p.scenarioId) : undefined);
          return {
            id: p.id,
            action: p.action,
            name: p.scenario?.name ?? scenarioNames.get(p.scenarioId ?? "") ?? p.before?.name ?? "Removed scenario",
            does: p.scenario ? inWords(p.scenario) : null,
            did: was ? inWords(was) : null,
            draft: p.scenario,
            why: p.why,
            status: p.status,
          };
        }),
    })),
    competitors: competitors.map((c) => {
      const mineRates = rates.filter((r) => r.id === c.id).sort((a, b) => b.nights - a.nights)[0];
      return {
        id: c.id,
        name: c.name,
        url: c.url,
        bedrooms: c.bedrooms,
        reads: c.listingId !== null,
        error: c.checkError,
        nights: mineRates?.nights ?? 0,
        average: mineRates ? formatMoneyMinor(Math.round(mineRates.average / 100) * 100, mineRates.currency) : null,
        averageValue: mineRates ? mineRates.average / 100 : 0,
        currency: mineRates?.currency ?? null,
        seen: mineRates ? new Date(mineRates.seen).toISOString() : null,
      };
    }),
    changes: changes.map((c) => ({ ...c, at: c.at.toISOString() })),
  };
}

export type AutopilotPage = Awaited<ReturnType<typeof loadAutopilotPage>>;
