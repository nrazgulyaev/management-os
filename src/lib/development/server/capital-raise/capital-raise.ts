import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { computeFeasibility, validateInputs } from "@/lib/development/feasibility/feasibility-pure";
import { parseInputs } from "@/lib/development/server/feasibility/feasibility";
import {
  computeCapacity,
  computeFundingGap,
  isStage,
  pipelineTotals,
  type Capacity,
  type GapResult,
  type NeedSource,
  type PipelineTotals,
  type Stage,
} from "@/lib/development/capital-raise/capital-raise-pure";
import { ownedRow, orgOfInvestor } from "@/lib/tenancy/row-owner";

function db() {
  const d = getDb();
  if (!d) throw new Error("Database unavailable");
  return d;
}

export interface RaiseProject {
  id: string;
  name: string;
}
export async function listRaiseProjects(organizationId: string): Promise<RaiseProject[]> {
  return rowsOf<RaiseProject>(
    await db().execute(sql`SELECT id, name FROM projects WHERE organization_id = ${organizationId} ORDER BY name`),
  );
}

export interface RaiseTarget {
  targetMinor: bigint;
  targetCloseDate: string | null;
  notes: string | null;
}
export interface ProspectRow {
  id: string;
  investorId: string | null;
  investorCode: string | null;
  name: string;
  contactEmail: string | null;
  contactPhone: string | null;
  amountMinor: bigint;
  probabilityPct: number;
  stage: Stage;
  expectedCloseDate: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  notes: string | null;
  commitmentId: string | null;
  commitmentCode: string | null;
  convertedAt: string | null;
  updatedAt: string;
}
export interface ActivityRow {
  id: string;
  prospectId: string;
  kind: string;
  body: string | null;
  actorName: string | null;
  createdAt: string;
}
export interface OrgUser {
  id: string;
  name: string;
}
export interface InvestorOption {
  id: string;
  code: string;
  name: string;
}

export interface RaiseView {
  project: RaiseProject;
  target: RaiseTarget | null;
  prospects: ProspectRow[];
  activity: ActivityRow[];
  users: OrgUser[];
  investors: InvestorOption[];
  committedMinor: bigint;
  receivedDrawdownsMinor: bigint;
  receivedCallsMinor: bigint;
  pipeline: PipelineTotals;
  capacity: Capacity;
  need: { source: NeedSource; minor: bigint | null; label: string };
  gap: GapResult;
}

/** Need for a project: baseline feasibility peak funding, else active budget total. */
export async function getProjectNeed(
  organizationId: string,
  projectId: string,
): Promise<{ source: NeedSource; minor: bigint | null; label: string }> {
  const [m] = rowsOf<{ id: string; name: string; inputs: unknown }>(
    await db().execute(sql`
      SELECT id, name, inputs FROM feasibility_models
       WHERE organization_id = ${organizationId} AND project_id = ${projectId}
         AND is_baseline AND archived_at IS NULL
       LIMIT 1`),
  );
  if (m) {
    const inputs = parseInputs(m.inputs, new Date().toISOString().slice(0, 7));
    if (validateInputs(inputs).length === 0) {
      const peak = computeFeasibility(inputs).peakFunding;
      return {
        source: "feasibility_baseline",
        minor: BigInt(Math.round(peak * 100)),
        label: `Peak funding from the baseline feasibility model "${m.name}"`,
      };
    }
  }
  const [b] = rowsOf<{ total: string | null }>(
    await db().execute(sql`
      SELECT sum(budgeted_amount_usd_minor)::text AS total
        FROM dev_budget_lines
       WHERE project_id = ${projectId} AND organization_id = ${organizationId} AND superseded_at IS NULL`),
  );
  if (b?.total && BigInt(b.total) > 0n) {
    return {
      source: "project_budget",
      minor: BigInt(b.total),
      label: "Total of the project's active budget lines (no baseline feasibility model)",
    };
  }
  return { source: "none", minor: null, label: "No baseline feasibility model or budget for this project yet" };
}

export async function getRaiseView(organizationId: string, projectId: string): Promise<RaiseView | null> {
  const d = db();
  const [project] = rowsOf<RaiseProject>(
    await d.execute(sql`SELECT id, name FROM projects WHERE id = ${projectId} AND organization_id = ${organizationId}`),
  );
  if (!project) return null;

  const [t] = rowsOf<{ target: string; close: string | null; notes: string | null }>(
    await d.execute(sql`
      SELECT target_usd_minor::text AS target, target_close_date::text AS close, notes
        FROM capital_raise_targets
       WHERE organization_id = ${organizationId} AND project_id = ${projectId}`),
  );
  const target: RaiseTarget | null = t
    ? { targetMinor: BigInt(t.target), targetCloseDate: t.close, notes: t.notes }
    : null;

  const rawProspects = rowsOf<{
    id: string; investor_id: string | null; investor_code: string | null; prospect_name: string;
    contact_email: string | null; contact_phone: string | null; amount: string; probability_pct: number;
    stage: string; expected_close_date: string | null; owner_user_id: string | null; owner_name: string | null;
    notes: string | null; commitment_id: string | null; commitment_code: string | null;
    converted_at: string | null; updated_at: string;
  }>(
    await d.execute(sql`
      SELECT p.id, p.investor_id, i.investor_code, p.prospect_name, p.contact_email, p.contact_phone,
             p.amount_usd_minor::text AS amount, p.probability_pct, p.stage, p.expected_close_date::text,
             p.owner_user_id, u.full_name AS owner_name, p.notes, p.commitment_id,
             c.commitment_code, p.converted_at::text, p.updated_at::text
        FROM capital_raise_prospects p
        LEFT JOIN investors i ON i.id = p.investor_id AND i.organization_id = p.organization_id
        LEFT JOIN app_users u ON u.id = p.owner_user_id AND u.organization_id = p.organization_id
        LEFT JOIN capital_commitments c ON c.id = p.commitment_id AND c.organization_id = p.organization_id
       WHERE p.organization_id = ${organizationId} AND p.project_id = ${projectId}
       ORDER BY p.updated_at DESC`),
  );
  const prospects: ProspectRow[] = rawProspects.map((r) => ({
    id: r.id,
    investorId: r.investor_id,
    investorCode: r.investor_code,
    name: r.prospect_name,
    contactEmail: r.contact_email,
    contactPhone: r.contact_phone,
    amountMinor: BigInt(r.amount),
    probabilityPct: r.probability_pct,
    stage: isStage(r.stage) ? r.stage : "contacted",
    expectedCloseDate: r.expected_close_date,
    ownerUserId: r.owner_user_id,
    ownerName: r.owner_name,
    notes: r.notes,
    commitmentId: r.commitment_id,
    commitmentCode: r.commitment_code,
    convertedAt: r.converted_at,
    updatedAt: r.updated_at,
  }));

  const activity = rowsOf<{ id: string; prospect_id: string; kind: string; body: string | null; actor: string | null; created_at: string }>(
    await d.execute(sql`
      SELECT a.id, a.prospect_id, a.kind, a.body, u.full_name AS actor, a.created_at::text
        FROM capital_raise_activity a
        JOIN capital_raise_prospects p ON p.id = a.prospect_id AND p.organization_id = ${organizationId}
        LEFT JOIN app_users u ON u.id = a.actor_user_id
       WHERE a.organization_id = ${organizationId} AND p.project_id = ${projectId}
       ORDER BY a.created_at DESC
       LIMIT 400`),
  ).map((r) => ({
    id: r.id,
    prospectId: r.prospect_id,
    kind: r.kind,
    body: r.body,
    actorName: r.actor,
    createdAt: r.created_at,
  }));

  const users = rowsOf<OrgUser>(
    await d.execute(sql`
      SELECT id, full_name AS name FROM app_users
       WHERE organization_id = ${organizationId} AND status = 'active' ORDER BY full_name`),
  );
  const investors = rowsOf<InvestorOption>(
    await d.execute(sql`
      SELECT id, investor_code AS code, legal_name AS name FROM investors
       WHERE organization_id = ${organizationId} AND status <> 'exited' ORDER BY legal_name`),
  );

  // Committed = non-cancelled commitments on this project (USD minor).
  const [cm] = rowsOf<{ total: string | null }>(
    await d.execute(sql`
      SELECT sum(c.committed_amount_usd_minor)::text AS total
        FROM capital_commitments c
        JOIN projects p ON p.id = c.project_id AND p.organization_id = ${organizationId}
       WHERE c.project_id = ${projectId} AND c.status <> 'cancelled'
         AND ${ownedRow(sql`c.organization_id`, organizationId, orgOfInvestor(sql`c.investor_id`))}`),
  );
  // Received (a): capital drawdowns confirmed received.
  const [dd] = rowsOf<{ total: string | null }>(
    await d.execute(sql`
      SELECT sum(w.amount_usd_minor)::text AS total
        FROM capital_drawdowns w
        JOIN capital_commitments c ON c.id = w.commitment_id
        JOIN projects p ON p.id = c.project_id AND p.organization_id = ${organizationId}
       WHERE c.project_id = ${projectId} AND w.status = 'received' AND c.status <> 'cancelled'
         AND ${ownedRow(sql`c.organization_id`, organizationId, orgOfInvestor(sql`c.investor_id`))}`),
  );
  // Received (b): capital-call allocations with a recorded receipt (numeric USD -> cents).
  const [cc] = rowsOf<{ total: string | null }>(
    await d.execute(sql`
      SELECT sum(round(a.received_usd * 100))::bigint::text AS total
        FROM capital_call_allocations a
        JOIN capital_calls k ON k.id = a.call_id
       WHERE k.organization_id = ${organizationId} AND k.project_id = ${projectId}
         AND k.status <> 'cancelled' AND a.received_at IS NOT NULL`),
  );
  const committedMinor = BigInt(cm?.total ?? "0");
  const receivedDrawdownsMinor = BigInt(dd?.total ?? "0");
  const receivedCallsMinor = BigInt(cc?.total ?? "0");

  const pipeline = pipelineTotals(
    prospects.map((p) => ({
      amountMinor: p.amountMinor,
      probabilityPct: p.probabilityPct,
      stage: p.stage,
      converted: p.convertedAt !== null,
    })),
  );
  const capacity = computeCapacity({ targetMinor: target?.targetMinor ?? null, committedMinor, pipeline });
  const need = await getProjectNeed(organizationId, projectId);
  const gap = computeFundingGap({
    needMinor: need.minor,
    receivedMinor: receivedDrawdownsMinor + receivedCallsMinor,
    committedMinor,
    expectedMinor: pipeline.weightedMinor,
  });

  return {
    project, target, prospects, activity, users, investors,
    committedMinor, receivedDrawdownsMinor, receivedCallsMinor,
    pipeline, capacity, need, gap,
  };
}
