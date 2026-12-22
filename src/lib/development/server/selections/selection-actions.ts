"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { sendDevOsEmail } from "@/lib/development/server/email";
import { createChangeOrder } from "@/lib/development/server/change-orders/change-order-actions";
import { isSafeImageUrl, parseUsdToMinor, formatUsdMinor } from "@/lib/development/selections/selections-pure";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

/**
 * GP-side buyer-selections writes. Org + actor come from the session; every id
 * (project / category / option / unit type / selection / variation) is re-checked
 * against the org. Approving a priced selection creates a PENDING contract
 * variation record only: contract totals, payment schedules and invoices are
 * never modified here. Exports are async functions only (each one is an RPC).
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const BASE = "/development-os/selections";
const uuid = z.string().uuid();

async function ctx() {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  return { db, organizationId, userId: user.appUser?.id ?? null };
}
type Ctx = Awaited<ReturnType<typeof ctx>>;

async function audit(c: Ctx, action: string, entityType: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await recordAuditEvent({ organizationId: c.organizationId, actorUserId: c.userId, action, entityType, entityId, metadata });
}

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message ?? "Invalid input." };
  return { ok: false, error: errorText(e, "Something went wrong.") };
}

async function ownCategory(c: Ctx, categoryId: string) {
  const [r] = rowsOf<{ id: string; project_id: string }>(
    await c.db.execute(sql`SELECT id, project_id FROM selection_categories WHERE id = ${categoryId} AND organization_id = ${c.organizationId}`),
  );
  return r ?? null;
}

const dateOrNull = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Deadline must be a date.")
  .nullable()
  .optional();

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------
const categorySchema = z.object({
  projectId: uuid,
  name: z.string().trim().min(1, "Category name is required.").max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  deadline: dateOrNull,
});

export async function createSelectionCategory(input: z.input<typeof categorySchema>): Promise<Result<{ id: string }>> {
  return userFacing(async () => {
  try {
    const c = await ctx();
    const p = categorySchema.parse(input);
    const [proj] = rowsOf<{ id: string }>(
      await c.db.execute(sql`SELECT id FROM projects WHERE id = ${p.projectId} AND organization_id = ${c.organizationId}`),
    );
    if (!proj) return { ok: false, error: "Project not found." };
    const [dup] = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        SELECT id FROM selection_categories
        WHERE project_id = ${p.projectId} AND organization_id = ${c.organizationId} AND NOT is_archived AND lower(name) = lower(${p.name})`),
    );
    if (dup) return { ok: false, error: "A category with this name already exists." };
    const [row] = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        INSERT INTO selection_categories (organization_id, project_id, name, description, deadline, created_by, sort_order)
        VALUES (${c.organizationId}, ${p.projectId}, ${p.name}, ${p.description ?? null}, ${p.deadline ?? null}, ${c.userId},
          (SELECT coalesce(max(sort_order), 0) + 1 FROM selection_categories WHERE project_id = ${p.projectId} AND organization_id = ${c.organizationId}))
        RETURNING id`),
    );
    await audit(c, "selection_category.created", "selection_category", row.id, { projectId: p.projectId, name: p.name, deadline: p.deadline ?? null });
    revalidatePath(BASE);
    return { ok: true, id: row.id };
  } catch (e) {
    return fail(e);
  }
});
}

const categoryUpdateSchema = z.object({
  categoryId: uuid,
  name: z.string().trim().min(1, "Category name is required.").max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  deadline: dateOrNull,
});

export async function updateSelectionCategory(input: z.input<typeof categoryUpdateSchema>): Promise<Result> {
  return userFacing(async () => {
  try {
    const c = await ctx();
    const p = categoryUpdateSchema.parse(input);
    if (!(await ownCategory(c, p.categoryId))) return { ok: false, error: "Category not found." };
    await c.db.execute(sql`
      UPDATE selection_categories SET name = ${p.name}, description = ${p.description ?? null}, deadline = ${p.deadline ?? null}, updated_at = now()
      WHERE id = ${p.categoryId} AND organization_id = ${c.organizationId}`);
    await audit(c, "selection_category.updated", "selection_category", p.categoryId, { deadline: p.deadline ?? null });
    revalidatePath(BASE);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
});
}

export async function archiveSelectionCategory(input: { categoryId: string }): Promise<Result> {
  return userFacing(async () => {
  try {
    const c = await ctx();
    const categoryId = uuid.parse(input.categoryId);
    if (!(await ownCategory(c, categoryId))) return { ok: false, error: "Category not found." };
    const [used] = rowsOf<{ n: number }>(
      await c.db.execute(sql`SELECT count(*)::int AS n FROM unit_selections WHERE category_id = ${categoryId} AND organization_id = ${c.organizationId} AND status IN ('submitted','approved')`),
    );
    if (used.n > 0) return { ok: false, error: "Buyers already have submitted or approved choices in this category." };
    await c.db.execute(sql`UPDATE selection_categories SET is_archived = true, updated_at = now() WHERE id = ${categoryId} AND organization_id = ${c.organizationId}`);
    await audit(c, "selection_category.archived", "selection_category", categoryId);
    revalidatePath(BASE);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
});
}

const optionSchema = z.object({
  categoryId: uuid,
  name: z.string().trim().min(1, "Option name is required.").max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  imageUrl: z.string().trim().max(1000).nullable().optional(),
  /** Dollars typed by a person, "0" = included. Parsed to minor units on the server. */
  priceUsd: z.string().trim().max(20),
  costEstimateUsd: z.string().trim().max(20).nullable().optional(),
  leadTimeDays: z.number().int().min(0).max(1000).nullable().optional(),
  unitTypeIds: z.array(uuid).max(50).default([]),
});

async function validateOption(c: Ctx, p: z.infer<typeof optionSchema>) {
  const cat = await ownCategory(c, p.categoryId);
  if (!cat) throw new Error("Category not found.");
  const price = parseUsdToMinor(p.priceUsd || "0");
  if (price == null) throw new Error("Price must be a non-negative dollar amount.");
  let cost: bigint | null = null;
  if (p.costEstimateUsd) {
    cost = parseUsdToMinor(p.costEstimateUsd);
    if (cost == null) throw new Error("Cost estimate must be a non-negative dollar amount.");
  }
  if (p.imageUrl && !isSafeImageUrl(p.imageUrl)) throw new Error("Image link must be an https URL.");
  if (p.unitTypeIds.length > 0) {
    const ids = [...new Set(p.unitTypeIds)];
    const ok = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        SELECT t.id FROM unit_types t JOIN projects pr ON pr.id = t.project_id
        WHERE pr.organization_id = ${c.organizationId} AND t.project_id = ${cat.project_id}
          AND t.id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`),
    );
    if (ok.length !== ids.length) throw new Error("A unit type does not belong to this project.");
  }
  return { price, cost };
}

function uuidArray(ids: string[]) {
  return ids.length === 0 ? sql`'{}'::uuid[]` : sql`ARRAY[${sql.join([...new Set(ids)].map((i) => sql`${i}`), sql`, `)}]::uuid[]`;
}

export async function createSelectionOption(input: z.input<typeof optionSchema>): Promise<Result<{ id: string }>> {
  return userFacing(async () => {
  try {
    const c = await ctx();
    const p = optionSchema.parse(input);
    const { price, cost } = await validateOption(c, p);
    const [row] = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        INSERT INTO selection_options (organization_id, category_id, name, description, image_url, price_delta_usd_minor,
          cost_estimate_usd_minor, lead_time_days, unit_type_ids, sort_order)
        VALUES (${c.organizationId}, ${p.categoryId}, ${p.name}, ${p.description ?? null}, ${p.imageUrl || null}, ${price.toString()}::bigint,
          ${cost == null ? null : cost.toString()}::bigint, ${p.leadTimeDays ?? null}, ${uuidArray(p.unitTypeIds)},
          (SELECT coalesce(max(sort_order), 0) + 1 FROM selection_options WHERE category_id = ${p.categoryId}))
        RETURNING id`),
    );
    await audit(c, "selection_option.created", "selection_option", row.id, { categoryId: p.categoryId, priceDeltaUsdMinor: price.toString() });
    revalidatePath(BASE);
    return { ok: true, id: row.id };
  } catch (e) {
    return fail(e);
  }
});
}

const optionUpdateSchema = optionSchema.omit({ categoryId: true }).extend({ optionId: uuid });

export async function updateSelectionOption(input: z.input<typeof optionUpdateSchema>): Promise<Result> {
  return userFacing(async () => {
  try {
    const c = await ctx();
    const p = optionUpdateSchema.parse(input);
    const [cur] = rowsOf<{ category_id: string }>(
      await c.db.execute(sql`SELECT category_id FROM selection_options WHERE id = ${p.optionId} AND organization_id = ${c.organizationId}`),
    );
    if (!cur) return { ok: false, error: "Option not found." };
    const { price, cost } = await validateOption(c, { ...p, categoryId: cur.category_id });
    await c.db.execute(sql`
      UPDATE selection_options SET name = ${p.name}, description = ${p.description ?? null}, image_url = ${p.imageUrl || null},
        price_delta_usd_minor = ${price.toString()}::bigint, cost_estimate_usd_minor = ${cost == null ? null : cost.toString()}::bigint,
        lead_time_days = ${p.leadTimeDays ?? null}, unit_type_ids = ${uuidArray(p.unitTypeIds)}, updated_at = now()
      WHERE id = ${p.optionId} AND organization_id = ${c.organizationId}`);
    await audit(c, "selection_option.updated", "selection_option", p.optionId, { priceDeltaUsdMinor: price.toString() });
    revalidatePath(BASE);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
});
}

export async function archiveSelectionOption(input: { optionId: string }): Promise<Result> {
  return userFacing(async () => {
  try {
    const c = await ctx();
    const optionId = uuid.parse(input.optionId);
    const [cur] = rowsOf<{ id: string }>(
      await c.db.execute(sql`SELECT id FROM selection_options WHERE id = ${optionId} AND organization_id = ${c.organizationId}`),
    );
    if (!cur) return { ok: false, error: "Option not found." };
    const [used] = rowsOf<{ n: number }>(
      await c.db.execute(sql`SELECT count(*)::int AS n FROM unit_selections WHERE option_id = ${optionId} AND organization_id = ${c.organizationId} AND status IN ('submitted','approved')`),
    );
    if (used.n > 0) return { ok: false, error: "A buyer has already submitted or been approved for this option." };
    await c.db.execute(sql`UPDATE selection_options SET is_archived = true, updated_at = now() WHERE id = ${optionId} AND organization_id = ${c.organizationId}`);
    await audit(c, "selection_option.archived", "selection_option", optionId);
    revalidatePath(BASE);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
});
}

// ---------------------------------------------------------------------------
// Review: approve / reject a submitted selection
// ---------------------------------------------------------------------------
const reviewSchema = z.object({
  selectionId: uuid,
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(1000).nullable().optional(),
});

export async function reviewUnitSelection(
  input: z.input<typeof reviewSchema>,
): Promise<Result<{ status: "approved" | "rejected"; variationId: string | null }>> {
  return userFacing(async () => {
  try {
    const c = await ctx();
    const p = reviewSchema.parse(input);
    if (p.decision === "reject" && !p.note) return { ok: false, error: "Add a short reason so the buyer knows what to change." };
    const newStatus = p.decision === "approve" ? "approved" : "rejected";

    const out = await c.db.transaction(async (tx) => {
      // Atomic state gate: only a SUBMITTED selection of this org can be decided, exactly once.
      const [sel] = rowsOf<{
        id: string; villa_id: string; buyer_id: string; option_id: string; category_id: string; price: string;
      }>(
        await tx.execute(sql`
          UPDATE unit_selections SET status = ${newStatus}, reviewed_by = ${c.userId}, reviewed_at = now(), review_note = ${p.note ?? null}, updated_at = now()
          WHERE id = ${p.selectionId} AND organization_id = ${c.organizationId} AND status = 'submitted'
          RETURNING id, villa_id, buyer_id, option_id, category_id, price_delta_usd_minor::text AS price`),
      );
      if (!sel) return null;

      const [ctxRow] = rowsOf<{ project_id: string; unit_code: string; category_name: string; option_name: string }>(
        await tx.execute(sql`
          SELECT v.project_id, v.unit_code, c.name AS category_name, o.name AS option_name
          FROM villas v, selection_categories c, selection_options o
          WHERE v.id = ${sel.villa_id} AND c.id = ${sel.category_id} AND o.id = ${sel.option_id}
            AND c.organization_id = ${c.organizationId} AND o.organization_id = ${c.organizationId}`),
      );
      let variationId: string | null = null;
      if (newStatus === "approved" && BigInt(sel.price) !== 0n) {
        // Pending RECORD only — contract totals / schedules / invoices are not touched.
        const [grp] = rowsOf<{ id: string }>(
          await tx.execute(sql`
            SELECT id FROM contract_groups WHERE organization_id = ${c.organizationId} AND villa_id = ${sel.villa_id} AND status <> 'cancelled'
            ORDER BY created_at DESC LIMIT 1`),
        );
        const [v] = rowsOf<{ id: string }>(
          await tx.execute(sql`
            INSERT INTO contract_variations (organization_id, project_id, villa_id, contract_group_id, buyer_id, source_type, source_id,
              title, price_delta_usd_minor, created_by)
            VALUES (${c.organizationId}, ${ctxRow.project_id}, ${sel.villa_id}, ${grp?.id ?? null}, ${sel.buyer_id}, 'selection', ${sel.id},
              ${`${ctxRow.category_name}: ${ctxRow.option_name}`}, ${sel.price}::bigint, ${c.userId})
            ON CONFLICT (source_type, source_id) WHERE source_id IS NOT NULL DO NOTHING
            RETURNING id`),
        );
        variationId = v?.id ?? null;
        if (variationId) {
          await tx.execute(sql`UPDATE unit_selections SET variation_id = ${variationId} WHERE id = ${sel.id} AND organization_id = ${c.organizationId}`);
        }
      }
      return { sel, ctxRow, variationId };
    });
    if (!out) return { ok: false, error: "This selection is not awaiting review (it may already be decided)." };

    await audit(c, newStatus === "approved" ? "unit_selection.approved" : "unit_selection.rejected", "unit_selection", out.sel.id, {
      villaId: out.sel.villa_id, priceDeltaUsdMinor: out.sel.price, variationId: out.variationId,
    });
    if (out.variationId) {
      await audit(c, "contract_variation.created", "contract_variation", out.variationId, {
        villaId: out.sel.villa_id, priceDeltaUsdMinor: out.sel.price, status: "pending_amendment",
      });
    }
    await notifyBuyerOfDecision(c, out.sel.buyer_id, out.ctxRow.unit_code, out.ctxRow.category_name, out.ctxRow.option_name, newStatus, p.note ?? null, out.sel.id);
    revalidatePath(BASE);
    return { ok: true, status: newStatus, variationId: out.variationId };
  } catch (e) {
    return fail(e);
  }
});
}

/** Buyers are not an in-app notification recipient type, so they are told by email (dry-run unless email is configured). */
async function notifyBuyerOfDecision(
  c: Ctx, buyerId: string, unitCode: string, category: string, option: string, status: "approved" | "rejected", note: string | null, selectionId: string,
) {
  try {
    const [b] = rowsOf<{ display_name: string; primary_email: string | null }>(
      await c.db.execute(sql`SELECT display_name, primary_email FROM buyers WHERE id = ${buyerId} AND organization_id = ${c.organizationId}`),
    );
    if (!b?.primary_email) return;
    const text = [
      `Hello ${b.display_name},`,
      "",
      status === "approved"
        ? `Your selection for ${unitCode} has been approved: ${category} - ${option}. Any price difference will be added to your contract by a formal amendment; nothing is charged automatically.`
        : `Your selection for ${unitCode} (${category} - ${option}) needs a change.${note ? ` Reason: ${note}` : ""} Please choose again in your buyer portal.`,
    ].join("\n");
    await sendDevOsEmail({
      to: b.primary_email,
      toName: b.display_name,
      subject: status === "approved" ? `Selection approved: ${category}` : `Selection needs a change: ${category}`,
      bodyText: text,
      bodyHtml: `<p>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").split("\n").join("<br>")}</p>`,
      metadata: { triggerEntityType: "unit_selection", triggerEntityId: selectionId, templateName: `selection_${status}`, organizationId: c.organizationId },
    });
  } catch {
    // Email is best-effort; the decision itself is already saved and visible in the portal.
  }
}

// ---------------------------------------------------------------------------
// Variations
// ---------------------------------------------------------------------------
const resolveSchema = z.object({
  variationId: uuid,
  status: z.enum(["amended", "cancelled"]),
  note: z.string().trim().max(1000).nullable().optional(),
});

/** Record the outcome of the manual contract amendment. This changes only the variation row, never the contract. */
export async function resolveContractVariation(input: z.input<typeof resolveSchema>): Promise<Result> {
  return userFacing(async () => {
  try {
    const c = await ctx();
    const p = resolveSchema.parse(input);
    const rows = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        UPDATE contract_variations SET status = ${p.status}, resolved_by = ${c.userId}, resolved_at = now(), resolution_note = ${p.note ?? null}
        WHERE id = ${p.variationId} AND organization_id = ${c.organizationId} AND status = 'pending_amendment' RETURNING id`),
    );
    if (rows.length === 0) return { ok: false, error: "Variation not found or already resolved." };
    await audit(c, `contract_variation.${p.status}`, "contract_variation", p.variationId, { note: p.note ?? null });
    revalidatePath(BASE);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
});
}

/** Optional: open a DRAFT (status "requested") construction change order for the cost side of a variation. Never approved here. */
export async function createDraftChangeOrderForVariation(input: { variationId: string }): Promise<Result<{ changeOrderId: string }>> {
  return userFacing(async () => {
  try {
    const c = await ctx();
    const variationId = uuid.parse(input.variationId);
    const [v] = rowsOf<{
      id: string; project_id: string; villa_id: string; title: string; change_order_id: string | null; status: string;
      source_id: string | null; cost: string | null; price: string;
    }>(
      await c.db.execute(sql`
        SELECT cv.id, cv.project_id, cv.villa_id, cv.title, cv.change_order_id, cv.status, cv.source_id, cv.price_delta_usd_minor::text AS price,
               (SELECT o.cost_estimate_usd_minor::text FROM unit_selections s JOIN selection_options o ON o.id = s.option_id
                 WHERE s.id = cv.source_id AND s.organization_id = ${c.organizationId}) AS cost
        FROM contract_variations cv WHERE cv.id = ${variationId} AND cv.organization_id = ${c.organizationId}`),
    );
    if (!v) return { ok: false, error: "Variation not found." };
    if (v.change_order_id) return { ok: false, error: "A change order was already drafted for this variation." };
    if (v.status === "cancelled") return { ok: false, error: "This variation is cancelled." };
    const co = await createChangeOrder({
      title: `Buyer upgrade: ${v.title}`,
      projectId: v.project_id,
      villaId: v.villa_id,
      initiatedByType: "buyer_request",
      reason: "Buyer selection approved (upgrade over the included specification).",
      scopeChangeDescription: `${v.title}. Build the approved selection for this unit. Cost impact is the option's estimated cost${v.cost ? "" : " (not estimated: 0, please update)"}.`,
      costImpactMinor: BigInt(v.cost ?? "0"),
      costImpactCurrency: "USD",
      internalNotes: `Draft from contract variation ${v.id}. Buyer price delta ${formatUsdMinor(BigInt(v.price))} is NOT applied to any contract.`,
    });
    // Link only if still unlinked (guards a double-click race).
    const linked = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        UPDATE contract_variations SET change_order_id = ${co.id}
        WHERE id = ${variationId} AND organization_id = ${c.organizationId} AND change_order_id IS NULL RETURNING id`),
    );
    if (linked.length === 0) return { ok: false, error: "A change order was already drafted for this variation." };
    await audit(c, "contract_variation.change_order_drafted", "contract_variation", variationId, { changeOrderId: co.id });
    revalidatePath(BASE);
    return { ok: true, changeOrderId: co.id };
  } catch (e) {
    return fail(e);
  }
});
}
