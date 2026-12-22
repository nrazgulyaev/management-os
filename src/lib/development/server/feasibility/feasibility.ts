import "server-only";
import { getUnitAvailability } from "@/lib/development/server/sales/unit-availability";

import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { getCurrentFXRate } from "@/lib/development/server/fx";
import {
  DEFAULT_SCENARIOS,
  defaultInputs,
  type FeasibilityInputs,
  type PublishedSnapshot,
  type Scenarios,
} from "@/lib/development/feasibility/feasibility-pure";
import { orgOfInvestor } from "@/lib/tenancy/row-owner";

/**
 * Feasibility model reads + project pre-fill. Every query is scoped to the
 * caller's org; the investor read is scoped to the investor's own
 * commitments AND the project's org.
 */

function db() {
  const d = getDb();
  if (!d) throw new Error("Database unavailable");
  return d;
}

// ---------------------------------------------------------------------------
// Input validation (shared with actions)
// ---------------------------------------------------------------------------
const money = z.number().finite().min(0).max(1e12);
const pct = z.number().finite().min(0).max(100);
const month = z.number().int().min(0).max(240);

export const inputsSchema: z.ZodType<FeasibilityInputs> = z.object({
  startMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  land: z.object({ price: money, upfrontPct: pct, balanceMonth: month, acquisitionCostsPct: pct }),
  build: z.object({
    hardCost: money,
    softCostPct: pct,
    contingencyPct: pct,
    startMonth: month,
    durationMonths: z.number().int().min(1).max(120),
    curve: z.enum(["even", "s_curve"]),
  }),
  sales: z.object({
    units: z.number().finite().min(0).max(10_000),
    avgPrice: money,
    launchMonth: month,
    unitsPerMonth: z.number().finite().min(0.01).max(10_000),
    depositPct: pct,
    duringBuildPct: pct,
    commissionPct: pct,
    marketingPct: pct,
    saleTaxPct: pct,
  }),
  targets: z.object({
    discountRatePct: z.number().finite().min(0).max(100),
    targetIrrPct: z.number().finite().min(0).max(500),
    targetProfitOnCostPct: z.number().finite().min(0).max(500),
  }),
});

const adjust = z.object({
  pricePct: z.number().finite().min(-90).max(200),
  costPct: z.number().finite().min(-90).max(200),
  pacePct: z.number().finite().min(-95).max(500),
  delayMonths: z.number().int().min(0).max(60),
});
export const scenariosSchema: z.ZodType<Scenarios> = z.object({
  base: adjust,
  downside: adjust,
  upside: adjust,
});

/** Parse stored JSON defensively: fall back to defaults for broken rows. */
export function parseInputs(raw: unknown, fallbackStart: string): FeasibilityInputs {
  const p = inputsSchema.safeParse(raw);
  return p.success ? p.data : defaultInputs(fallbackStart);
}
export function parseScenarios(raw: unknown): Scenarios {
  const p = scenariosSchema.safeParse(raw);
  return p.success ? p.data : DEFAULT_SCENARIOS;
}

// ---------------------------------------------------------------------------
// Pre-fill from project data
// ---------------------------------------------------------------------------
export interface PrefillSource {
  field: string;
  label: string;
}

export interface Prefill {
  inputs: FeasibilityInputs;
  sources: PrefillSource[];
  /** Things we could not fill and the user must enter. */
  missing: string[];
}

export function nextMonthLabel(now: Date): string {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 2; // next month, 1-based
  return m > 12 ? `${y + 1}-01` : `${y}-${String(m).padStart(2, "0")}`;
}

function monthsBetween(fromYm: string, toIsoDate: string): number {
  const [fy, fm] = fromYm.split("-").map(Number);
  const [ty, tm] = toIsoDate.slice(0, 7).split("-").map(Number);
  return ty * 12 + tm - (fy * 12 + fm);
}

const toUsd = (minor: number | string | null, currency: string | null, idrRate: number | null): number | null => {
  if (minor === null) return null;
  const major = Number(minor) / 100;
  if (!currency || currency === "USD" || currency === "USDT") return major;
  if (currency === "IDR" && idrRate && idrRate > 0) return major / idrRate;
  return null;
};

export async function getProjectPrefill(organizationId: string, projectId: string, now: Date): Promise<Prefill | null> {
  const [p] = rowsOf<{ id: string; name: string; target_handover_date: string | null; planned_handover_date: string | null }>(
    await db().execute(sql`
      SELECT p.id, p.name, p.target_handover_date::text,
             (SELECT m.planned_handover_date::text FROM development_project_meta m WHERE m.project_id = p.id LIMIT 1) AS planned_handover_date
        FROM projects p
       WHERE p.id = ${projectId} AND p.organization_id = ${organizationId}`),
  );
  if (!p) return null;

  const start = nextMonthLabel(now);
  const inputs = defaultInputs(start);
  const sources: PrefillSource[] = [];
  const missing: string[] = [];
  const idrRate = await getCurrentFXRate("IDR");

  // Land: purchase price from the land payment schedule + planned transaction costs.
  const land = rowsOf<{ total: string | null; currency: string | null }>(
    await db().execute(sql`
      SELECT sum(s.total_purchase_price_minor)::text AS total, s.currency
        FROM land_payment_schedules s
        JOIN land_profiles lp ON lp.id = s.land_profile_id
       WHERE lp.project_id = ${projectId} AND lp.organization_id = ${organizationId}
       GROUP BY s.currency`),
  );
  let landUsd = 0;
  for (const r of land) landUsd += toUsd(r.total, r.currency, idrRate) ?? 0;
  if (landUsd > 0) {
    inputs.land.price = Math.round(landUsd);
    sources.push({ field: "Land price", label: "Land payment schedule" });
    const tx = rowsOf<{ total: string | null; currency: string | null }>(
      await db().execute(sql`
        SELECT sum(coalesce(c.planned_amount_minor, c.actual_amount_minor))::text AS total, c.currency
          FROM land_transaction_costs c
          JOIN land_profiles lp ON lp.id = c.land_profile_id
         WHERE lp.project_id = ${projectId} AND lp.organization_id = ${organizationId}
         GROUP BY c.currency`),
    );
    let txUsd = 0;
    for (const r of tx) txUsd += toUsd(r.total, r.currency, idrRate) ?? 0;
    if (txUsd > 0) {
      inputs.land.acquisitionCostsPct = Math.round((txUsd / landUsd) * 1000) / 10;
      sources.push({ field: "Acquisition costs", label: "Land transaction costs" });
    }
  } else {
    missing.push("Land price");
  }

  // Build: active budget lines (USD) first, else the latest approved BoQ.
  const [budget] = rowsOf<{ total: string | null }>(
    await db().execute(sql`
      SELECT sum(budgeted_amount_usd_minor)::text AS total
        FROM dev_budget_lines
       WHERE project_id = ${projectId} AND organization_id = ${organizationId} AND superseded_at IS NULL`),
  );
  const budgetUsd = budget?.total ? Number(budget.total) / 100 : 0;
  if (budgetUsd > 0) {
    inputs.build.hardCost = Math.round(budgetUsd);
    // The budget already holds soft costs + contingency lines.
    inputs.build.softCostPct = 0;
    inputs.build.contingencyPct = 0;
    sources.push({ field: "Build cost", label: "Project budget (all categories — soft costs and contingency set to 0%)" });
  } else {
    const [boq] = rowsOf<{ total: string | null; currency: string | null; title: string | null }>(
      await db().execute(sql`
        SELECT b.total_amount_minor::text AS total, b.currency, b.title
          FROM boq_documents b
          JOIN projects p ON p.id = b.project_id
         WHERE b.project_id = ${projectId} AND p.organization_id = ${organizationId}
           AND b.status = 'approved' AND b.total_amount_minor IS NOT NULL
         ORDER BY b.updated_at DESC NULLS LAST
         LIMIT 1`),
    );
    const boqUsd = boq ? toUsd(boq.total, boq.currency, idrRate) : null;
    if (boqUsd && boqUsd > 0) {
      inputs.build.hardCost = Math.round(boqUsd);
      sources.push({
        field: "Build cost",
        label:
          boq!.currency === "IDR" && idrRate
            ? `Approved BoQ${boq!.title ? ` "${boq!.title}"` : ""} at ${Math.round(idrRate).toLocaleString("en-US")} IDR/USD`
            : `Approved BoQ${boq!.title ? ` "${boq!.title}"` : ""}`,
      });
    } else {
      missing.push("Build cost");
    }
  }

  // Build timing from the handover date.
  const handover = p.target_handover_date ?? p.planned_handover_date;
  if (handover) {
    const toHandover = monthsBetween(start, handover);
    if (toHandover >= 2) {
      const startMonth = Math.min(inputs.build.startMonth, Math.max(0, toHandover - 2));
      inputs.build.startMonth = startMonth;
      inputs.build.durationMonths = Math.max(1, toHandover - startMonth);
      sources.push({ field: "Build timing", label: `Target handover ${handover.slice(0, 10)}` });
    }
  }

  // Sales: unit count + average price of priced units (USD).
  const [units] = rowsOf<{ units: number; priced: number; avg_usd: string | null }>(
    await db().execute(sql`
      SELECT count(*)::int AS units,
             count(px.price)::int AS priced,
             (avg(px.price) / 100)::text AS avg_usd
        FROM villas v
        LEFT JOIN LATERAL (
          SELECT COALESCE(
            (SELECT s.price_usd_minor FROM unit_price_snapshots s WHERE s.villa_id = v.id ORDER BY s.snapshot_date DESC LIMIT 1),
            (SELECT CASE WHEN m.target_sale_currency = 'USD' THEN m.target_sale_price_minor
                         WHEN m.current_market_currency = 'USD' THEN m.current_market_price_minor END
               FROM unit_development_meta m WHERE m.villa_id = v.id LIMIT 1)
          ) AS price
        ) px ON true
       WHERE v.project_id = ${projectId}`),
  );
  // Unit count + state breakdown come from the single availability resolver:
  // archived units are not part of the sales plan.
  const avail = await getUnitAvailability(organizationId, { projectId });
  const archivedUnits = avail.filter((a) => a.source.kind === "villa").length;
  const salesUnits = units ? Math.max(0, units.units - archivedUnits) : 0;
  const byState = (...st: string[]) => avail.filter((a) => st.includes(a.state)).length;
  if (units && salesUnits > 0) {
    inputs.sales.units = salesUnits;
    sources.push({
      field: "Units",
      label: `${salesUnits} units in the project (${byState("sold", "handed_over", "under_contract")} sold or under contract, ${byState("reserved")} reserved, ${byState("available", "held", "not_for_sale") - archivedUnits} unsold)`,
    });
    if (units.priced > 0 && units.avg_usd) {
      inputs.sales.avgPrice = Math.round(Number(units.avg_usd));
      sources.push({
        field: "Average price",
        label: `Average of ${units.priced} priced unit${units.priced === 1 ? "" : "s"}`,
      });
    } else {
      missing.push("Average sale price");
    }
  } else {
    missing.push("Units", "Average sale price");
  }

  return { inputs, sources, missing };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------
export interface ModelListRow {
  id: string;
  name: string;
  projectId: string | null;
  projectName: string | null;
  isBaseline: boolean;
  sharedAt: string | null;
  updatedAt: string;
  inputs: FeasibilityInputs;
  scenarios: Scenarios;
}

export async function listModels(organizationId: string): Promise<ModelListRow[]> {
  const rows = rowsOf<{
    id: string;
    name: string;
    project_id: string | null;
    project_name: string | null;
    is_baseline: boolean;
    shared_at: string | null;
    updated_at: string;
    inputs: unknown;
    scenarios: unknown;
  }>(
    await db().execute(sql`
      SELECT f.id, f.name, f.project_id, p.name AS project_name, f.is_baseline,
             f.shared_at::text, f.updated_at::text, f.inputs, f.scenarios
        FROM feasibility_models f
        LEFT JOIN projects p ON p.id = f.project_id AND p.organization_id = f.organization_id
       WHERE f.organization_id = ${organizationId} AND f.archived_at IS NULL
       ORDER BY f.updated_at DESC`),
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    projectId: r.project_id,
    projectName: r.project_name,
    isBaseline: r.is_baseline,
    sharedAt: r.shared_at,
    updatedAt: r.updated_at,
    inputs: parseInputs(r.inputs, nextMonthLabel(new Date())),
    scenarios: parseScenarios(r.scenarios),
  }));
}

export interface ModelDetail extends ModelListRow {
  notes: string | null;
  prefillSources: PrefillSource[];
  sharedSnapshot: PublishedSnapshot | null;
  sharedByName: string | null;
  updatedByName: string | null;
}

export async function getModel(organizationId: string, id: string): Promise<ModelDetail | null> {
  const [r] = rowsOf<{
    id: string;
    name: string;
    notes: string | null;
    project_id: string | null;
    project_name: string | null;
    is_baseline: boolean;
    shared_at: string | null;
    shared_snapshot: unknown;
    prefill_sources: unknown;
    updated_at: string;
    inputs: unknown;
    scenarios: unknown;
    shared_by_name: string | null;
    updated_by_name: string | null;
  }>(
    await db().execute(sql`
      SELECT f.id, f.name, f.notes, f.project_id, p.name AS project_name, f.is_baseline,
             f.shared_at::text, f.shared_snapshot, f.prefill_sources, f.updated_at::text,
             f.inputs, f.scenarios,
             su.full_name AS shared_by_name, uu.full_name AS updated_by_name
        FROM feasibility_models f
        LEFT JOIN projects p ON p.id = f.project_id AND p.organization_id = f.organization_id
        LEFT JOIN app_users su ON su.id = f.shared_by
        LEFT JOIN app_users uu ON uu.id = f.updated_by
       WHERE f.id = ${id} AND f.organization_id = ${organizationId} AND f.archived_at IS NULL`),
  );
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    notes: r.notes,
    projectId: r.project_id,
    projectName: r.project_name,
    isBaseline: r.is_baseline,
    sharedAt: r.shared_at,
    sharedSnapshot: (r.shared_snapshot as PublishedSnapshot | null) ?? null,
    prefillSources: Array.isArray(r.prefill_sources) ? (r.prefill_sources as PrefillSource[]) : [],
    updatedAt: r.updated_at,
    inputs: parseInputs(r.inputs, nextMonthLabel(new Date())),
    scenarios: parseScenarios(r.scenarios),
    sharedByName: r.shared_by_name,
    updatedByName: r.updated_by_name,
  };
}

export interface FeasibilityProject {
  id: string;
  name: string;
}

export async function listFeasibilityProjects(organizationId: string): Promise<FeasibilityProject[]> {
  return rowsOf<FeasibilityProject>(
    await db().execute(sql`
      SELECT id, name FROM projects WHERE organization_id = ${organizationId} ORDER BY name`),
  );
}

/** The project's baseline model id (for the project page link). */
export async function getBaselineForProject(
  organizationId: string,
  projectId: string,
): Promise<{ id: string; name: string; sharedAt: string | null } | null> {
  const [r] = rowsOf<{ id: string; name: string; shared_at: string | null }>(
    await db().execute(sql`
      SELECT id, name, shared_at::text FROM feasibility_models
       WHERE organization_id = ${organizationId} AND project_id = ${projectId}
         AND is_baseline AND archived_at IS NULL
       LIMIT 1`),
  );
  return r ? { id: r.id, name: r.name, sharedAt: r.shared_at } : null;
}

// ---------------------------------------------------------------------------
// Investor portal
// ---------------------------------------------------------------------------
export interface InvestorProjectForecast {
  projectId: string;
  projectName: string;
  snapshot: PublishedSnapshot;
}

/**
 * Published scenario snapshots for the projects this investor has a
 * commitment in. Only models the team explicitly published (shared_snapshot
 * set) on a project of the same org as the commitment.
 */
export async function listPublishedForecastsForInvestor(investorId: string): Promise<InvestorProjectForecast[]> {
  const rows = rowsOf<{ project_id: string; project_name: string; snapshot: unknown }>(
    await db().execute(sql`
      SELECT DISTINCT ON (p.id) p.id AS project_id, p.name AS project_name, f.shared_snapshot AS snapshot
        FROM capital_commitments cc
        JOIN projects p ON p.id = cc.project_id
        JOIN feasibility_models f
          ON f.project_id = p.id
         AND f.organization_id = p.organization_id
         AND f.is_baseline AND f.archived_at IS NULL
         AND f.shared_snapshot IS NOT NULL
       WHERE cc.investor_id = ${investorId}
         AND coalesce(cc.organization_id, ${orgOfInvestor(sql`cc.investor_id`)}) = p.organization_id
       ORDER BY p.id, f.shared_at DESC`),
  );
  return rows
    .filter((r) => r.snapshot && typeof r.snapshot === "object")
    .map((r) => ({ projectId: r.project_id, projectName: r.project_name, snapshot: r.snapshot as PublishedSnapshot }));
}
