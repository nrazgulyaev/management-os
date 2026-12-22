"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import {
  buildSnapshot,
  DEFAULT_SCENARIOS,
  defaultInputs,
  validateInputs,
  type FeasibilityInputs,
} from "@/lib/development/feasibility/feasibility-pure";
import {
  getProjectPrefill,
  inputsSchema,
  nextMonthLabel,
  parseInputs,
  parseScenarios,
  scenariosSchema,
} from "./feasibility";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Feasibility model writes. Org + actor come from the session; every model
 * and project id is re-checked against the org. Publishing freezes the
 * Base / Downside / Upside results into shared_snapshot — investors only
 * ever see that snapshot, never the live draft.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const BASE = "/development-os/feasibility";
const uuid = z.string().uuid();

async function ctx() {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  return { db, organizationId, userId: user.appUser?.id ?? null };
}
type Ctx = Awaited<ReturnType<typeof ctx>>;

async function audit(c: Ctx, action: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await recordAuditEvent({
    organizationId: c.organizationId,
    actorUserId: c.userId,
    action,
    entityType: "feasibility_model",
    entityId,
    metadata,
  });
}

interface OwnRow {
  id: string;
  name: string;
  project_id: string | null;
  is_baseline: boolean;
  shared_at: string | null;
  inputs: unknown;
  scenarios: unknown;
}

async function ownModel(c: Ctx, id: string): Promise<OwnRow | null> {
  const [r] = rowsOf<OwnRow>(
    await c.db.execute(sql`
      SELECT id, name, project_id, is_baseline, shared_at::text, inputs, scenarios
        FROM feasibility_models
       WHERE id = ${id} AND organization_id = ${c.organizationId} AND archived_at IS NULL`),
  );
  return r ?? null;
}

async function ownProject(c: Ctx, projectId: string): Promise<boolean> {
  const [r] = rowsOf<{ id: string }>(
    await c.db.execute(sql`SELECT id FROM projects WHERE id = ${projectId} AND organization_id = ${c.organizationId}`),
  );
  return !!r;
}

function revalidate(id?: string, portal = true) {
  revalidatePath(BASE);
  if (id) revalidatePath(`${BASE}/${id}`);
  if (portal) revalidatePath("/investor-portal/forecasts");
}

// ---------------------------------------------------------------------------
const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  projectId: uuid.nullable(),
});

export async function createModelAction(input: unknown): Promise<Result<{ id: string; missing: string[] }>> {
  return userFacing(async () => {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Give the model a name." };
  const c = await ctx();
  const { name, projectId } = parsed.data;
  let inputs = defaultInputs(nextMonthLabel(new Date()));
  let sources: unknown[] = [];
  let missing: string[] = [];
  if (projectId) {
    if (!(await ownProject(c, projectId))) return { ok: false, error: "Project not found." };
    const pre = await getProjectPrefill(c.organizationId, projectId, new Date());
    if (pre) {
      inputs = pre.inputs;
      sources = pre.sources;
      missing = pre.missing;
    }
  }
  const [row] = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      INSERT INTO feasibility_models
        (organization_id, project_id, name, inputs, scenarios, prefill_sources, created_by, updated_by)
      VALUES (${c.organizationId}, ${projectId}, ${name},
              ${JSON.stringify(inputs)}::jsonb, ${JSON.stringify(DEFAULT_SCENARIOS)}::jsonb,
              ${JSON.stringify(sources)}::jsonb, ${c.userId}, ${c.userId})
      RETURNING id`),
  );
  await audit(c, "dev.feasibility.created", row.id, { projectId, prefilled: sources.length });
  revalidate(row.id, false);
  return { ok: true, id: row.id, missing };
});
}

const saveSchema = z.object({
  id: uuid,
  name: z.string().trim().min(1).max(120),
  notes: z.string().max(4000).nullable(),
  inputs: inputsSchema,
  scenarios: scenariosSchema,
});

export async function saveModelAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Some inputs are out of range — check the highlighted fields." };
  const c = await ctx();
  const m = await ownModel(c, parsed.data.id);
  if (!m) return { ok: false, error: "Model not found." };
  const { id, name, notes, inputs, scenarios } = parsed.data;
  await c.db.execute(sql`
    UPDATE feasibility_models
       SET name = ${name}, notes = ${notes?.trim() || null},
           inputs = ${JSON.stringify(inputs)}::jsonb, scenarios = ${JSON.stringify(scenarios)}::jsonb,
           updated_by = ${c.userId}, updated_at = now()
     WHERE id = ${id} AND organization_id = ${c.organizationId}`);
  await audit(c, "dev.feasibility.saved", id);
  revalidate(id, false);
  return { ok: true };
});
}

export async function refreshFromProjectAction(input: unknown): Promise<Result<{ missing: string[]; updated: string[]; inputs: FeasibilityInputs }>> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid model." };
  const c = await ctx();
  const m = await ownModel(c, parsed.data.id);
  if (!m) return { ok: false, error: "Model not found." };
  if (!m.project_id) return { ok: false, error: "This model isn't linked to a project." };
  const pre = await getProjectPrefill(c.organizationId, m.project_id, new Date());
  if (!pre) return { ok: false, error: "Project not found." };
  // Only overwrite the figures the project actually has; keep the user's assumptions.
  const cur = parseInputs(m.inputs, pre.inputs.startMonth);
  const updated: string[] = [];
  const fields = new Set(pre.sources.map((s) => s.field));
  if (fields.has("Land price")) {
    cur.land.price = pre.inputs.land.price;
    updated.push("Land price");
  }
  if (fields.has("Acquisition costs")) cur.land.acquisitionCostsPct = pre.inputs.land.acquisitionCostsPct;
  if (fields.has("Build cost")) {
    cur.build.hardCost = pre.inputs.build.hardCost;
    if (pre.inputs.build.softCostPct === 0) {
      cur.build.softCostPct = 0;
      cur.build.contingencyPct = 0;
    }
    updated.push("Build cost");
  }
  if (fields.has("Units")) {
    cur.sales.units = pre.inputs.sales.units;
    updated.push("Units");
  }
  if (fields.has("Average price")) {
    cur.sales.avgPrice = pre.inputs.sales.avgPrice;
    updated.push("Average price");
  }
  await c.db.execute(sql`
    UPDATE feasibility_models
       SET inputs = ${JSON.stringify(cur)}::jsonb, prefill_sources = ${JSON.stringify(pre.sources)}::jsonb,
           updated_by = ${c.userId}, updated_at = now()
     WHERE id = ${m.id} AND organization_id = ${c.organizationId}`);
  await audit(c, "dev.feasibility.refreshed", m.id, { updated });
  revalidate(m.id, false);
  return { ok: true, missing: pre.missing, updated, inputs: cur };
});
}

export async function duplicateModelAction(input: unknown): Promise<Result<{ id: string }>> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid model." };
  const c = await ctx();
  const m = await ownModel(c, parsed.data.id);
  if (!m) return { ok: false, error: "Model not found." };
  const name = `${m.name} (copy)`.slice(0, 120);
  const [row] = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      INSERT INTO feasibility_models
        (organization_id, project_id, name, notes, inputs, scenarios, prefill_sources, created_by, updated_by)
      SELECT organization_id, project_id, ${name}, notes, inputs, scenarios, prefill_sources, ${c.userId}, ${c.userId}
        FROM feasibility_models WHERE id = ${m.id} AND organization_id = ${c.organizationId}
      RETURNING id`),
  );
  await audit(c, "dev.feasibility.duplicated", row.id, { from: m.id });
  revalidate(row.id, false);
  return { ok: true, id: row.id };
});
}

export async function setBaselineAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid, baseline: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };
  const c = await ctx();
  const m = await ownModel(c, parsed.data.id);
  if (!m) return { ok: false, error: "Model not found." };
  if (!m.project_id) return { ok: false, error: "Link the model to a project first." };
  if (parsed.data.baseline) {
    await c.db.transaction(async (tx) => {
      // The previous baseline stops being shared with investors too.
      await tx.execute(sql`
        UPDATE feasibility_models
           SET is_baseline = false, shared_snapshot = NULL, shared_at = NULL, shared_by = NULL, updated_at = now()
         WHERE organization_id = ${c.organizationId} AND project_id = ${m.project_id}
           AND is_baseline AND id <> ${m.id}`);
      await tx.execute(sql`
        UPDATE feasibility_models SET is_baseline = true, updated_at = now()
         WHERE id = ${m.id} AND organization_id = ${c.organizationId}`);
    });
  } else {
    await c.db.execute(sql`
      UPDATE feasibility_models
         SET is_baseline = false, shared_snapshot = NULL, shared_at = NULL, shared_by = NULL, updated_at = now()
       WHERE id = ${m.id} AND organization_id = ${c.organizationId}`);
  }
  await audit(c, parsed.data.baseline ? "dev.feasibility.baseline_set" : "dev.feasibility.baseline_cleared", m.id, {
    projectId: m.project_id,
  });
  revalidate(m.id);
  return { ok: true };
});
}

/**
 * Publish (or re-publish) the model's current Base / Downside / Upside to
 * the investor portal. Makes it the project's baseline. Uses the SAVED
 * inputs — unsaved edits in the browser are not published.
 */
export async function publishToInvestorsAction(input: unknown): Promise<Result<{ publishedAt: string }>> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid model." };
  const c = await ctx();
  const m = await ownModel(c, parsed.data.id);
  if (!m) return { ok: false, error: "Model not found." };
  if (!m.project_id) return { ok: false, error: "Link the model to a project first — investors see forecasts per project." };
  const inputs = parseInputs(m.inputs, nextMonthLabel(new Date()));
  const problems = validateInputs(inputs);
  if (problems.length) return { ok: false, error: `Fix the model before publishing: ${problems[0]}` };
  const now = new Date();
  const snapshot = buildSnapshot(m.name, inputs, parseScenarios(m.scenarios), now);
  await c.db.transaction(async (tx) => {
    await tx.execute(sql`
      UPDATE feasibility_models
         SET is_baseline = false, shared_snapshot = NULL, shared_at = NULL, shared_by = NULL, updated_at = now()
       WHERE organization_id = ${c.organizationId} AND project_id = ${m.project_id}
         AND is_baseline AND id <> ${m.id}`);
    await tx.execute(sql`
      UPDATE feasibility_models
         SET is_baseline = true, shared_snapshot = ${JSON.stringify(snapshot)}::jsonb,
             shared_at = ${now.toISOString()}, shared_by = ${c.userId}, updated_at = now()
       WHERE id = ${m.id} AND organization_id = ${c.organizationId}`);
  });
  await audit(c, "dev.feasibility.published", m.id, {
    projectId: m.project_id,
    baseIrr: snapshot.scenarios.find((s) => s.key === "base")?.irr ?? null,
  });
  revalidate(m.id);
  return { ok: true, publishedAt: now.toISOString() };
});
}

export async function unpublishAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid model." };
  const c = await ctx();
  const m = await ownModel(c, parsed.data.id);
  if (!m) return { ok: false, error: "Model not found." };
  await c.db.execute(sql`
    UPDATE feasibility_models
       SET shared_snapshot = NULL, shared_at = NULL, shared_by = NULL, updated_at = now()
     WHERE id = ${m.id} AND organization_id = ${c.organizationId}`);
  await audit(c, "dev.feasibility.unpublished", m.id, { projectId: m.project_id });
  revalidate(m.id);
  return { ok: true };
});
}

export async function archiveModelAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid model." };
  const c = await ctx();
  const m = await ownModel(c, parsed.data.id);
  if (!m) return { ok: false, error: "Model not found." };
  await c.db.execute(sql`
    UPDATE feasibility_models
       SET archived_at = now(), is_baseline = false, shared_snapshot = NULL, shared_at = NULL, shared_by = NULL,
           updated_by = ${c.userId}, updated_at = now()
     WHERE id = ${m.id} AND organization_id = ${c.organizationId}`);
  await audit(c, "dev.feasibility.archived", m.id, { wasShared: !!m.shared_at });
  revalidate(m.id);
  return { ok: true };
});
}
