"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  devOsPurchaseRequests,
  procurementQuotations,
} from "@/lib/db/schema/procurement";
import { devCostCategories } from "@/lib/db/schema/dev-finance";
import { vendors } from "@/lib/db/schema/site-operations";
import { selectQuotation } from "./procurement-actions";
import { getCategoryBudgetPositions, resolveOrderFx } from "./po-encumbrance";
import { awardImpact, toUsdMinor } from "./po-money-pure";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

/**
 * Sprint MD-1 — Server action for the
 * `/development-os/procurement/quotation-comparison` matrix's
 * "Award split" footer button.
 *
 * Input shape: `{ supplierChoicesByPrId: { [prId]: vendorId } }` —
 * the operator picks one winning vendor per PR row in the matrix.
 * This action loops the choices, looks up the matching
 * (PR, vendor) quotation, and calls the existing atomic
 * `selectQuotation` for each. `selectQuotation` itself enforces
 * single-winner-per-PR via a DB partial unique index and creates the
 * downstream `material_purchase_orders` row in the same transaction.
 *
 * Returns the created PO ids + per-PR error list. Rows that already
 * have a selected quotation are skipped with a `already_selected`
 * note rather than failing the whole batch.
 */

const inputSchema = z.object({
  /** Map of PR id → chosen vendor id. */
  supplierChoicesByPrId: z.record(z.string().uuid(), z.string().uuid()),
  /**
   * Phase 4 #4 — map of PR id → budget category the PO is reserved against.
   * Required for every chosen row: an award without a category would create
   * an un-budgeted PO.
   */
  costCategoryByPrId: z.record(z.string().uuid(), z.string().uuid()),
});

export interface AwardRowResult {
  prId: string;
  ok: boolean;
  poId?: string;
  poCode?: string;
  error?: string;
}

export interface AwardSplitResult {
  totalRows: number;
  successCount: number;
  skippedCount: number;
  errorCount: number;
  results: AwardRowResult[];
}

export async function createPoFromQuotationComparison(
  input: z.input<typeof inputSchema>,
): Promise<AwardSplitResult> {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = inputSchema.parse(input);
  const db = requireDb();

  const prIds = Object.keys(parsed.supplierChoicesByPrId);
  const missingCategory = prIds.filter((id) => !parsed.costCategoryByPrId[id]);
  if (missingCategory.length > 0) {
    throw new Error(
      `Pick a budget category for every awarded row (${missingCategory.length} missing).`,
    );
  }
  if (prIds.length === 0) {
    return {
      totalRows: 0,
      successCount: 0,
      skippedCount: 0,
      errorCount: 0,
      results: [],
    };
  }

  // Pre-load every quotation row for these PRs so we can match the
  // chosen (PR, vendor) → quotation_id without a per-row DB hit.
  const quotationRows = await db
    .select({
      id: procurementQuotations.id,
      purchaseRequestId: procurementQuotations.purchaseRequestId,
      vendorId: procurementQuotations.vendorId,
      status: procurementQuotations.status,
    })
    .from(procurementQuotations)
    // SECURITY: scope the pre-load to the caller org so foreign PR ids in the
    // supplierChoices map cannot reveal other orgs' quotation ids/vendors.
    .where(
      and(
        inArray(procurementQuotations.purchaseRequestId, prIds),
        eq(procurementQuotations.organizationId, organizationId),
      ),
    );

  const quotationByPrAndVendor = new Map<string, (typeof quotationRows)[number]>();
  for (const q of quotationRows) {
    quotationByPrAndVendor.set(`${q.purchaseRequestId}::${q.vendorId}`, q);
  }

  const results: AwardRowResult[] = [];
  let successCount = 0;
  let skippedCount = 0;

  for (const [prId, vendorId] of Object.entries(parsed.supplierChoicesByPrId)) {
    const quotation = quotationByPrAndVendor.get(`${prId}::${vendorId}`);
    if (!quotation) {
      results.push({
        prId,
        ok: false,
        error: `no_quotation_for_vendor: ${vendorId}`,
      });
      continue;
    }
    if (quotation.status === "selected") {
      results.push({
        prId,
        ok: true,
        error: "already_selected",
      });
      skippedCount += 1;
      continue;
    }
    try {
      const out = await selectQuotation({
        quotationId: quotation.id,
        selectionReason: "Awarded via quotation-comparison matrix",
        costCategoryId: parsed.costCategoryByPrId[prId],
      });
      results.push({
        prId,
        ok: true,
        poId: out.poId,
        poCode: out.poCode,
      });
      successCount += 1;
    } catch (err) {
      results.push({
        prId,
        ok: false,
        error: errorText(err),
      });
    }
  }

  const errorCount = results.filter(
    (r) => !r.ok && r.error !== "already_selected",
  ).length;
  if (successCount > 0) {
    revalidatePath("/development-os/procurement/quotation-comparison");
    revalidatePath("/development-os/materials");
    revalidatePath("/development-os/finance/budget");
    revalidatePath("/development-os/cabinets/procurement-manager/pos");
  }
  return {
    totalRows: results.length,
    successCount,
    skippedCount,
    errorCount,
    results,
  };
});
}

// ---------------------------------------------------------------------------
// Phase 4 #4 — award preview (the confirmation step). Read-only: shows every
// PO the award would create, in its own currency and in USD at today's FX,
// and what is left in each budget category afterwards.
// ---------------------------------------------------------------------------

export interface AwardPreviewRow {
  prId: string;
  requestCode: string;
  materialName: string;
  vendorName: string;
  currency: string;
  amountOriginalMinor: string;
  amountUsdMinor: string | null;
  categoryId: string;
  categoryName: string;
  alreadySelected: boolean;
  error?: string;
}

export interface AwardPreviewCategory {
  categoryId: string;
  categoryName: string;
  projectId: string;
  newCommitUsdMinor: string;
  availableBeforeUsdMinor: string;
  availableAfterUsdMinor: string;
  overBudget: boolean;
  unbudgeted: boolean;
}

export interface AwardPreview {
  rows: AwardPreviewRow[];
  categories: AwardPreviewCategory[];
  totalUsdMinor: string;
  creatableCount: number;
}

export async function previewQuotationAward(
  input: z.input<typeof inputSchema>,
): Promise<AwardPreview> {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = inputSchema.parse(input);
  const db = requireDb();
  const prIds = Object.keys(parsed.supplierChoicesByPrId);
  if (prIds.length === 0) {
    return { rows: [], categories: [], totalUsdMinor: "0", creatableCount: 0 };
  }

  const prs = await db
    .select({
      id: devOsPurchaseRequests.id,
      requestCode: devOsPurchaseRequests.requestCode,
      materialName: devOsPurchaseRequests.materialName,
      projectId: devOsPurchaseRequests.projectId,
    })
    .from(devOsPurchaseRequests)
    .where(
      and(
        inArray(devOsPurchaseRequests.id, prIds),
        eq(devOsPurchaseRequests.organizationId, organizationId),
      ),
    );
  const prById = new Map(prs.map((p) => [p.id, p]));
  const quotes = await db
    .select({
      purchaseRequestId: procurementQuotations.purchaseRequestId,
      vendorId: procurementQuotations.vendorId,
      status: procurementQuotations.status,
      totalAmountMinor: procurementQuotations.totalAmountMinor,
      currency: procurementQuotations.currency,
      vendorName: vendors.legalName,
    })
    .from(procurementQuotations)
    .leftJoin(vendors, eq(vendors.id, procurementQuotations.vendorId))
    .where(
      and(
        inArray(procurementQuotations.purchaseRequestId, prIds),
        eq(procurementQuotations.organizationId, organizationId),
      ),
    );
  const quoteBy = new Map(quotes.map((q) => [`${q.purchaseRequestId}::${q.vendorId}`, q]));
  const categoryIds = [...new Set(Object.values(parsed.costCategoryByPrId))];
  const cats = categoryIds.length
    ? await db
        .select({ id: devCostCategories.id, name: devCostCategories.displayName })
        .from(devCostCategories)
        .where(
          and(
            inArray(devCostCategories.id, categoryIds),
            eq(devCostCategories.organizationId, organizationId),
          ),
        )
    : [];
  const catName = new Map(cats.map((c) => [c.id, c.name]));

  const today = new Date().toISOString().slice(0, 10);
  const fxCache = new Map<string, number | Error>();
  const fxFor = async (cur: string): Promise<number | Error> => {
    if (!fxCache.has(cur)) {
      fxCache.set(cur, await resolveOrderFx(cur, today).catch((e: unknown) => e as Error));
    }
    return fxCache.get(cur)!;
  };

  const rows: AwardPreviewRow[] = [];
  // (projectId, categoryId) → new USD commitment
  const groups = new Map<string, { projectId: string; categoryId: string; usd: bigint }>();
  let total = BigInt(0);
  for (const [prId, vendorId] of Object.entries(parsed.supplierChoicesByPrId)) {
    const pr = prById.get(prId);
    const q = quoteBy.get(`${prId}::${vendorId}`);
    const categoryId = parsed.costCategoryByPrId[prId] ?? "";
    const base = {
      prId,
      requestCode: pr?.requestCode ?? prId.slice(0, 8),
      materialName: pr?.materialName ?? "",
      vendorName: q?.vendorName ?? "—",
      currency: q?.currency ?? "",
      amountOriginalMinor: q ? String(q.totalAmountMinor) : "0",
      amountUsdMinor: null as string | null,
      categoryId,
      categoryName: catName.get(categoryId) ?? "—",
      alreadySelected: q?.status === "selected",
    };
    if (!pr || !q) {
      rows.push({ ...base, error: "No quotation from this vendor." });
      continue;
    }
    if (!catName.has(categoryId)) {
      rows.push({ ...base, error: "Pick a budget category." });
      continue;
    }
    if (base.alreadySelected) {
      rows.push(base);
      continue;
    }
    const fx = await fxFor(q.currency);
    if (fx instanceof Error) {
      rows.push({ ...base, error: fx.message });
      continue;
    }
    const usd = toUsdMinor(BigInt(q.totalAmountMinor), q.currency, fx);
    total += usd;
    rows.push({ ...base, amountUsdMinor: usd.toString() });
    const key = `${pr.projectId}::${categoryId}`;
    const g = groups.get(key) ?? { projectId: pr.projectId, categoryId, usd: BigInt(0) };
    g.usd += usd;
    groups.set(key, g);
  }

  const categories: AwardPreviewCategory[] = [];
  const byProject = new Map<string, string[]>();
  for (const g of groups.values()) {
    byProject.set(g.projectId, [...(byProject.get(g.projectId) ?? []), g.categoryId]);
  }
  for (const [projectId, catIds] of byProject) {
    const positions = await getCategoryBudgetPositions(db, organizationId, projectId, catIds);
    for (const categoryId of catIds) {
      const g = groups.get(`${projectId}::${categoryId}`)!;
      const impact = awardImpact(positions.get(categoryId)!, g.usd);
      categories.push({
        categoryId,
        categoryName: catName.get(categoryId) ?? "—",
        projectId,
        newCommitUsdMinor: g.usd.toString(),
        availableBeforeUsdMinor: impact.availableBefore.toString(),
        availableAfterUsdMinor: impact.availableAfter.toString(),
        overBudget: impact.overBudget,
        unbudgeted: impact.unbudgeted,
      });
    }
  }

  return {
    rows,
    categories,
    totalUsdMinor: total.toString(),
    creatableCount: rows.filter((r) => !r.error && !r.alreadySelected).length,
  };
});
}
