"use server";

import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import {
  devOsPurchaseRequests,
  procurementQuotations,
  procurementQuotationLines,
  approvalThresholds,
} from "@/lib/db/schema/procurement";
import { materialPurchaseOrders, materialPoLines } from "@/lib/db/schema/site-operations";
import { submittals } from "@/lib/db/schema/submittals";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import {
  assertCategoryInOrg,
  encumberPurchaseOrder,
  guessCategoryForRequest,
  resolveOrderFx,
} from "./po-encumbrance";
import { poMoneyFromQuotation } from "./po-money-pure";
import { isSubmittalApproved } from "@/features/development/coordination/coordination-model";
import type { SubmittalStatus } from "@/lib/db/schema/submittals";
import { approvalCovers, approvalRefusal, canApprove, isRoleSufficient } from "./approval-helpers";
import { assertMayApprove, requiredApproval, rolesOfColleague } from "./approval-gate";
import { companyThresholds, ensureOwnThresholds, patchCompanyThreshold } from "./approval-thresholds-store";
import { userFacing } from "@/lib/errors/user-error-pure";
import { requireOrgStaff } from "@/features/auth/require-staff";

/**
 * Procurement actions: create PR → submit → approve (using configurable
 * threshold matrix) → quotations → select winner → create PO atomically.
 */

const createPrSchema = z.object({
  projectId: z.string().uuid(),
  unitId: z.string().uuid().optional(),
  materialName: z.string().min(1).max(300),
  materialCategory: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  quantity: z.union([z.number(), z.string()]),
  unitOfMeasure: z.string().min(1).max(50),
  reason: z.string().min(1).max(2000),
  requiredByDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  urgency: z.enum(["low", "normal", "high", "critical"]).default("normal"),
  estimatedCostMinor: z.union([z.bigint(), z.string(), z.number()]).optional(),
  estimatedCurrency: z.string().length(3).default("IDR"),
  preferredSupplierId: z.string().uuid().optional(),
  notes: z.string().max(2000).optional(),
});

export async function createPurchaseRequest(
  input: z.input<typeof createPrSchema>,
): Promise<{ id: string; requestCode: string }> {
  return userFacing(async () => {
  const parsed = createPrSchema.parse(input);
  const me = await requireInternalUser();
  const meId = me.appUser?.id;
  if (!meId) throw new Error("Internal user must be authenticated");
  const organizationId = await requireOrgId();
  const db = requireDb();
  const requestCode = `PR-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
  const [row] = await db
    .insert(devOsPurchaseRequests)
    .values({
      organizationId,
      requestCode,
      requestedBy: meId,
      projectId: parsed.projectId,
      unitId: parsed.unitId ?? null,
      materialName: parsed.materialName,
      materialCategory: parsed.materialCategory,
      description: parsed.description ?? null,
      quantity: String(parsed.quantity),
      unitOfMeasure: parsed.unitOfMeasure,
      reason: parsed.reason,
      requiredByDate: parsed.requiredByDate,
      urgency: parsed.urgency,
      estimatedCostMinor:
        parsed.estimatedCostMinor != null ? toBig(parsed.estimatedCostMinor) : null,
      estimatedCurrency: parsed.estimatedCurrency,
      preferredSupplierId: parsed.preferredSupplierId ?? null,
      notes: parsed.notes ?? null,
    })
    .returning({ id: devOsPurchaseRequests.id });

  await recordAuditEvent({
    organizationId,
    actorUserId: meId,
    action: "procurement.pr.create",
    entityType: "purchase_request",
    entityId: row.id,
    after: {
      requestCode,
      projectId: parsed.projectId,
      materialName: parsed.materialName,
      urgency: parsed.urgency,
    },
    metadata: { projectId: parsed.projectId },
  });

  return { id: row.id, requestCode };
});
}

const transitionSchema = z.object({
  requestId: z.string().uuid(),
  newStatus: z.enum([
    "draft",
    "submitted",
    "approved",
    "quotations_in_progress",
    "quotation_selected",
    "po_created",
    "rejected",
    "cancelled",
  ]),
  rejectionReason: z.string().max(2000).optional(),
});

const APPROVED_STATES: readonly string[] = ["approved", "quotations_in_progress", "quotation_selected", "po_created"];

/**
 * Transition a purchase request status. For 'approved', checks the company's
 * `approval_thresholds` against the amount and the caller's own roles.
 */
export async function transitionPurchaseRequest(
  input: z.input<typeof transitionSchema>,
): Promise<{ ok: true }> {
  return userFacing(async () => {
  const parsed = transitionSchema.parse(input);
  const me = await requireInternalUser();
  const meId = me.appUser?.id ?? null;
  const organizationId = await requireOrgId();
  const db = requireDb();
  return await db.transaction(async (tx) => {
    // SECURITY: scope the PR load to the caller org so a foreign request id
    // cannot be transitioned.
    const [pr] = await tx
      .select()
      .from(devOsPurchaseRequests)
      .where(
        and(
          eq(devOsPurchaseRequests.id, parsed.requestId),
          eq(devOsPurchaseRequests.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!pr) throw new Error("Purchase request not found");

    // ── SUBMITTAL → PROCUREMENT gate ───────────────────────────────────
    // A PR gated by a material/shop-drawing submittal cannot reach the
    // procurement-commit states (quotation_selected / po_created) until that
    // submittal is approved. This is the authoritative cross-cabinet guard;
    // the coordination cabinet only records the unblock for audit.
    const GATED_TARGETS: readonly string[] = ["quotation_selected", "po_created"];
    if (pr.gatingSubmittalId && GATED_TARGETS.includes(parsed.newStatus)) {
      const [sub] = await tx
        .select({ status: submittals.status, ref: submittals.ref })
        .from(submittals)
        .where(
          and(
            eq(submittals.id, pr.gatingSubmittalId),
            eq(submittals.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!sub || !isSubmittalApproved(sub.status as SubmittalStatus)) {
        throw new Error(
          `Blocked: submittal ${sub?.ref ?? "(linked)"} must be approved before this purchase request can proceed to ${parsed.newStatus.replace(/_/g, " ")}.`,
        );
      }
    }

    // Approval limits: approving takes the role the amount asks for, and the
    // steps after approval cannot be reached around it.
    const AFTER_APPROVAL: readonly string[] = ["quotations_in_progress", "quotation_selected", "po_created"];
    const alreadyApproved = APPROVED_STATES.includes(pr.status);
    if (parsed.newStatus === "approved" || (AFTER_APPROVAL.includes(parsed.newStatus) && !alreadyApproved)) {
      await assertMayApprove(tx, {
        organizationId,
        actorRoles: me.roles,
        type: "purchase_request",
        amountMinor: pr.estimatedCostMinor != null ? BigInt(pr.estimatedCostMinor) : null,
        currency: pr.estimatedCurrency ?? "USD",
      });
    }

    await tx
      .update(devOsPurchaseRequests)
      .set({
        status: parsed.newStatus,
        approvedAt: parsed.newStatus === "approved" ? new Date() : pr.approvedAt,
        approvedBy: parsed.newStatus === "approved" ? meId : pr.approvedBy,
        rejectionReason:
          parsed.newStatus === "rejected"
            ? parsed.rejectionReason ?? pr.rejectionReason
            : pr.rejectionReason,
        submittedAt:
          parsed.newStatus === "submitted" ? new Date() : pr.submittedAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(devOsPurchaseRequests.id, parsed.requestId),
          eq(devOsPurchaseRequests.organizationId, organizationId),
        ),
      );

    await recordAuditEvent({
      organizationId,
      actorUserId: meId,
      action: "procurement.pr.transition",
      entityType: "purchase_request",
      entityId: pr.id,
      before: { status: pr.status },
      after: { status: parsed.newStatus },
      metadata: {
        requestCode: pr.requestCode,
        rejectionReason: parsed.rejectionReason ?? null,
      },
    });

    return { ok: true as const };
  });
});
}

const addQuotationSchema = z.object({
  purchaseRequestId: z.string().uuid(),
  vendorId: z.string().uuid(),
  totalAmountMinor: z.union([z.bigint(), z.string(), z.number()]),
  currency: z.string().length(3).default("IDR"),
  quotationNumber: z.string().max(100).optional(),
  validityUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  paymentTerms: z.string().max(200).optional(),
  deliveryEstimatedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().max(2000).optional(),
  lines: z
    .array(
      z.object({
        lineNumber: z.number().int().min(1),
        description: z.string().min(1).max(500),
        quantity: z.union([z.number(), z.string()]),
        unitOfMeasure: z.string().min(1).max(50),
        unitPriceMinor: z.union([z.bigint(), z.string(), z.number()]),
      }),
    )
    .optional(),
});

export async function addQuotation(
  input: z.input<typeof addQuotationSchema>,
): Promise<{ id: string }> {
  return userFacing(async () => {
  const parsed = addQuotationSchema.parse(input);
  const me = await requireInternalUser();
  const meId = me.appUser?.id ?? null;
  const organizationId = await requireOrgId();
  const db = requireDb();
  return await db.transaction(async (tx) => {
    // SECURITY (confused-deputy): the parent PR must belong to the caller org,
    // otherwise a foreign PR id could get a quotation attached + status bumped.
    const [parentPr] = await tx
      .select({ id: devOsPurchaseRequests.id })
      .from(devOsPurchaseRequests)
      .where(
        and(
          eq(devOsPurchaseRequests.id, parsed.purchaseRequestId),
          eq(devOsPurchaseRequests.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!parentPr) throw new Error("Purchase request not found");

    const [q] = await tx
      .insert(procurementQuotations)
      .values({
        organizationId,
        purchaseRequestId: parsed.purchaseRequestId,
        vendorId: parsed.vendorId,
        totalAmountMinor: toBig(parsed.totalAmountMinor),
        currency: parsed.currency,
        quotationNumber: parsed.quotationNumber ?? null,
        validityUntil: parsed.validityUntil ?? null,
        paymentTerms: parsed.paymentTerms ?? null,
        deliveryEstimatedDate: parsed.deliveryEstimatedDate ?? null,
        notes: parsed.notes ?? null,
      })
      .returning({ id: procurementQuotations.id });
    if (parsed.lines) {
      for (const l of parsed.lines) {
        await tx.insert(procurementQuotationLines).values({
          organizationId,
          quotationId: q.id,
          lineNumber: l.lineNumber,
          description: l.description,
          quantity: String(l.quantity),
          unitOfMeasure: l.unitOfMeasure,
          unitPriceMinor: toBig(l.unitPriceMinor),
        });
      }
    }
    // Bump request status if still 'approved'.
    await tx
      .update(devOsPurchaseRequests)
      .set({ status: "quotations_in_progress", updatedAt: new Date() })
      .where(
        and(
          eq(devOsPurchaseRequests.id, parsed.purchaseRequestId),
          eq(devOsPurchaseRequests.status, "approved"),
          eq(devOsPurchaseRequests.organizationId, organizationId),
        ),
      );

    await recordAuditEvent({
      organizationId,
      actorUserId: meId,
      action: "procurement.quotation.add",
      entityType: "procurement_quotation",
      entityId: q.id,
      after: {
        purchaseRequestId: parsed.purchaseRequestId,
        vendorId: parsed.vendorId,
        totalAmountMinor: toBig(parsed.totalAmountMinor).toString(),
        currency: parsed.currency,
      },
      metadata: { lineCount: parsed.lines?.length ?? 0 },
    });

    return { id: q.id };
  });
});
}

const selectQuotationSchema = z.object({
  quotationId: z.string().uuid(),
  selectionReason: z.string().max(2000).optional(),
  /**
   * Phase 4 #4 — budget category the PO is reserved against. When given, the
   * award creates a dev_commitments_ledger row (encumbrance) linked from the
   * PO. Optional only for legacy single-quote paths; the comparison matrix
   * always sends one.
   */
  costCategoryId: z.string().uuid().optional(),
});

/**
 * Select a winning quotation. Atomic: marks the quotation 'selected',
 * marks its siblings 'rejected', creates a `material_purchase_orders`
 * row, and links the PR to the new PO. The DB partial unique index
 * `procurement_quotations_selected_unique` enforces single-winner.
 */
export async function selectQuotation(
  input: z.input<typeof selectQuotationSchema>,
): Promise<{
  ok: true;
  poId: string;
  poCode: string;
}> {
  return userFacing(async () => {
  const parsed = selectQuotationSchema.parse(input);
  const me = await requireInternalUser();
  const meId = me.appUser?.id ?? null;
  const organizationId = await requireOrgId();
  const db = requireDb();
  if (parsed.costCategoryId) {
    await assertCategoryInOrg(db, organizationId, parsed.costCategoryId);
  }
  const orderDate = new Date().toISOString().slice(0, 10);
  return await db.transaction(async (tx) => {
    // SECURITY (confused-deputy): scope the quotation load to the caller org so
    // a foreign quotation id cannot drive a PO write into this org.
    const [q] = await tx
      .select()
      .from(procurementQuotations)
      .where(
        and(
          eq(procurementQuotations.id, parsed.quotationId),
          eq(procurementQuotations.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!q) throw new Error("Quotation not found");
    if (q.status !== "received" && q.status !== "under_review") {
      throw new Error(`Cannot select quotation in '${q.status}' state`);
    }

    // The parent PR must also belong to the caller org (defense in depth — the
    // quotation already shares the org, but the PO inherits pr.projectId).
    const [pr] = await tx
      .select()
      .from(devOsPurchaseRequests)
      .where(
        and(
          eq(devOsPurchaseRequests.id, q.purchaseRequestId),
          eq(devOsPurchaseRequests.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!pr) throw new Error("Purchase request missing");

    // The order is what costs money, so the limits are checked on the quotation.
    // The request's approval counts when the price stayed within what it allowed.
    const estimateMinor = pr.estimatedCostMinor != null ? BigInt(pr.estimatedCostMinor) : null;
    const forOrder = await requiredApproval(tx, organizationId, "purchase_request", BigInt(q.totalAmountMinor), q.currency);
    const forRequest = await requiredApproval(tx, organizationId, "purchase_request", estimateMinor, pr.estimatedCurrency ?? "USD");
    const approverRoles = await rolesOfColleague(tx, organizationId, pr.approvedBy);
    const requestCovers =
      APPROVED_STATES.includes(pr.status) && approvalCovers(forRequest, forOrder) && canApprove(approverRoles, forOrder);
    if (!requestCovers && !canApprove(me.roles, forOrder)) throw new Error(approvalRefusal(forOrder));

    // Reject siblings.
    await tx
      .update(procurementQuotations)
      .set({
        status: "rejected",
        rejectionReason:
          "Not selected — another quotation chosen for this request",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(procurementQuotations.purchaseRequestId, q.purchaseRequestId),
          sql`${procurementQuotations.id} != ${q.id}`,
          sql`${procurementQuotations.status} IN ('received','under_review')`,
          eq(procurementQuotations.organizationId, organizationId),
        ),
      );

    // Mark winner.
    await tx
      .update(procurementQuotations)
      .set({
        status: "selected",
        selectedAt: new Date(),
        selectedBy: meId,
        selectionReason: parsed.selectionReason ?? null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(procurementQuotations.id, q.id),
          eq(procurementQuotations.organizationId, organizationId),
        ),
      );

    // Create PO. Header carries the original amount + currency and the USD
    // equivalent at the order-date FX snapshot (Phase 4 #4: previously the
    // IDR total was stored as USD with fx 1.0). The single line's unit price
    // is total / quantity so the generated line total matches the header.
    const fx = await resolveOrderFx(q.currency, orderDate);
    const money = poMoneyFromQuotation({
      totalMinor: BigInt(q.totalAmountMinor),
      currency: q.currency,
      quantity: pr.quantity,
      fx,
    });
    const poCode = `PO-${orderDate.slice(0, 4)}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    let commitmentLedgerId: string | null = null;
    const categoryId =
      parsed.costCategoryId ??
      (await guessCategoryForRequest(tx, organizationId, pr.materialCategory));
    if (categoryId) {
      commitmentLedgerId = await encumberPurchaseOrder(tx, {
        organizationId,
        projectId: pr.projectId,
        categoryId,
        poCode,
        currency: q.currency,
        totalOriginalMinor: money.totalOriginalMinor,
        totalUsdMinor: money.totalUsdMinor,
        fx: money.fx,
        orderDate,
        expectedDate: q.deliveryEstimatedDate ?? null,
        description: `PO ${poCode} — ${pr.requestCode} ${pr.materialName}`,
        actorUserId: meId,
      });
    }
    const [po] = await tx
      .insert(materialPurchaseOrders)
      .values({
        organizationId,
        poCode,
        projectId: pr.projectId,
        vendorId: q.vendorId,
        commitmentLedgerId,
        orderDate,
        expectedDeliveryDate: q.deliveryEstimatedDate ?? null,
        status: "ordered",
        totalAmountUsdMinor: money.totalUsdMinor,
        totalAmountCurrency: q.currency,
        totalAmountOriginalMinor: money.totalOriginalMinor,
        fxRateAtOrder: money.fx,
        notes: `Auto-generated from PR ${pr.requestCode} / Quotation ${q.id.slice(0, 8)}`,
      })
      .returning({ id: materialPurchaseOrders.id });

    // Insert a single PO line summarising the request — operator can
    // expand into multiple lines later via the existing materials surface.
    await tx.insert(materialPoLines).values({
      organizationId,
      poId: po.id,
      lineNumber: 1,
      materialName: pr.materialName,
      materialCategory: pr.materialCategory,
      unitOfMeasure: pr.unitOfMeasure,
      quantityOrdered: pr.quantity,
      unitPriceUsdMinor: money.unitPriceUsdMinor,
      unitPriceOriginalMinor: money.unitPriceOriginalMinor,
    });

    // Link PR to PO + flip status.
    await tx
      .update(devOsPurchaseRequests)
      .set({
        status: "po_created",
        generatedPoId: po.id,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(devOsPurchaseRequests.id, pr.id),
          eq(devOsPurchaseRequests.organizationId, organizationId),
        ),
      );

    await recordAuditEvent({
      organizationId,
      actorUserId: meId,
      action: "procurement.quotation.select",
      entityType: "procurement_quotation",
      entityId: q.id,
      before: { status: q.status },
      after: {
        status: "selected",
        poId: po.id,
        poCode,
        totalAmountMinor: BigInt(q.totalAmountMinor).toString(),
        currency: q.currency,
        totalAmountUsdMinor: money.totalUsdMinor.toString(),
        fxRateAtOrder: money.fx,
        commitmentLedgerId,
        costCategoryId: categoryId,
      },
      metadata: {
        purchaseRequestId: pr.id,
        requestCode: pr.requestCode,
        vendorId: q.vendorId,
        selectionReason: parsed.selectionReason ?? null,
      },
    });

    return { ok: true as const, poId: po.id, poCode };
  });
});
}

// =========================================================================
// Read-side queries
// =========================================================================

export async function listPurchaseRequests(opts?: {
  projectId?: string;
  status?: string;
  limit?: number;
}) {
  return userFacing(async () => {
  // SECURITY: was an unscoped IDOR read — now auth-gated + org-scoped.
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  const conditions = [eq(devOsPurchaseRequests.organizationId, organizationId)];
  if (opts?.projectId) conditions.push(eq(devOsPurchaseRequests.projectId, opts.projectId));
  if (opts?.status) conditions.push(eq(devOsPurchaseRequests.status, opts.status));
  return await db
    .select()
    .from(devOsPurchaseRequests)
    .where(and(...conditions))
    .orderBy(desc(devOsPurchaseRequests.createdAt))
    .limit(opts?.limit ?? 100);
});
}

export async function getPurchaseRequest(requestId: string) {
  return userFacing(async () => {
  // SECURITY: was an unscoped IDOR read — now auth-gated + org-scoped so a
  // foreign request id (and its quotations) cannot be read.
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  const [pr] = await db
    .select()
    .from(devOsPurchaseRequests)
    .where(
      and(
        eq(devOsPurchaseRequests.id, requestId),
        eq(devOsPurchaseRequests.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!pr) return null;
  const quotations = await db
    .select()
    .from(procurementQuotations)
    .where(
      and(
        eq(procurementQuotations.purchaseRequestId, requestId),
        eq(procurementQuotations.organizationId, organizationId),
      ),
    )
    .orderBy(procurementQuotations.totalAmountMinor);
  return { request: pr, quotations };
});
}

export async function listApprovalThresholds() {
  return userFacing(async () => {
  await requireOrgStaff();
  return companyThresholds(requireDb(), await requireOrgId());
});
}

function toBig(v: bigint | string | number): bigint {
  if (typeof v === "bigint") return v;
  return BigInt(typeof v === "number" ? Math.trunc(v) : v);
}

// ---------------------------------------------------------------------------
// Stage 6.P5.F — approval-thresholds CRUD (Tier 3 P3.6 closure).
//
// The matrix is operator-configurable from the settings UI. Backed by the
// `approval_thresholds` table: a company edits its own copy of the standard set
// (migrations 0047, 0320). Every mutation
// requires a director (or higher) — guarded by `requireInternalUser` +
// `isRoleSufficient`.
// ---------------------------------------------------------------------------

const upsertThresholdSchema = z.object({
  thresholdType: z.string().min(1),
  amountMinorMin: z.coerce.bigint().nonnegative(),
  amountMinorMax: z
    .union([z.coerce.bigint(), z.null()])
    .optional()
    .transform((v) => (v == null ? null : v)),
  currency: z.string().length(3),
  requiredRole: z.string().min(1),
  requiredApproverCount: z.coerce.number().int().min(1).max(10),
  notes: z.string().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
});

export async function createApprovalThreshold(
  input: z.input<typeof upsertThresholdSchema>,
): Promise<{ id: string }> {
  return userFacing(async () => {
  const user = await requireInternalUser();
  if (!user.roles.some((r) => isRoleSufficient(r, "director"))) {
    throw new Error("createApprovalThreshold: director role required");
  }
  const parsed = upsertThresholdSchema.parse(input);
  const organizationId = await requireOrgId();
  return requireDb().transaction(async (tx) => {
  await ensureOwnThresholds(tx, organizationId);
  const [row] = await tx
    .insert(approvalThresholds)
    .values({
      organizationId,
      thresholdType: parsed.thresholdType,
      amountMinorMin: parsed.amountMinorMin,
      amountMinorMax: parsed.amountMinorMax ?? null,
      currency: parsed.currency,
      requiredRole: parsed.requiredRole,
      requiredApproverCount: parsed.requiredApproverCount,
      notes: parsed.notes ?? null,
      isActive: parsed.isActive ?? true,
    })
    .returning({ id: approvalThresholds.id });
  return { id: row.id };
  });
});
}

export async function updateApprovalThreshold(
  id: string,
  input: Partial<z.input<typeof upsertThresholdSchema>>,
): Promise<void> {
  return userFacing(async () => {
  const user = await requireInternalUser();
  if (!user.roles.some((r) => isRoleSufficient(r, "director"))) {
    throw new Error("updateApprovalThreshold: director role required");
  }
  const parsed = upsertThresholdSchema.partial().parse(input);
  const patch: Partial<typeof approvalThresholds.$inferInsert> = {};
  if (parsed.thresholdType !== undefined) patch.thresholdType = parsed.thresholdType;
  if (parsed.amountMinorMin !== undefined)
    patch.amountMinorMin = parsed.amountMinorMin;
  if (parsed.amountMinorMax !== undefined)
    patch.amountMinorMax = parsed.amountMinorMax;
  if (parsed.currency !== undefined) patch.currency = parsed.currency;
  if (parsed.requiredRole !== undefined) patch.requiredRole = parsed.requiredRole;
  if (parsed.requiredApproverCount !== undefined)
    patch.requiredApproverCount = parsed.requiredApproverCount;
  if (parsed.notes !== undefined) patch.notes = parsed.notes;
  if (parsed.isActive !== undefined) patch.isActive = parsed.isActive;
  await patchCompanyThreshold(requireDb(), await requireOrgId(), id, patch);
});
}

export async function deactivateApprovalThreshold(id: string): Promise<void> {
  return userFacing(async () => {
  const user = await requireInternalUser();
  if (!user.roles.some((r) => isRoleSufficient(r, "director"))) {
    throw new Error("deactivateApprovalThreshold: director role required");
  }
  await patchCompanyThreshold(requireDb(), await requireOrgId(), id, { isActive: false });
});
}

// ---------------------------------------------------------------------------
// Stage 7.F.D.1 — Generate purchase requests (RFQ-eligible) from BOQ items.
//
// Given a list of BOQ item ids, materializes one draft purchase request per
// item, pre-populated with the item's description / quantity / unit /
// unit-rate × quantity. Returns the created request codes so the UI can
// link to them.
//
// Rationale: today operators transcribe BOQ rows into PR forms manually.
// This bridge automates the transcription. Each PR lands in `draft` state
// so the operator reviews / submits via the existing approval flow.
// ---------------------------------------------------------------------------

const generateRequestsFromBoqSchema = z.object({
  boqItemIds: z.array(z.string().uuid()).min(1).max(100),
  /** Required-by date applied to every generated request. */
  requiredByDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  urgency: z.enum(["low", "normal", "high", "critical"]).default("normal"),
  reasonPrefix: z
    .string()
    .max(500)
    .default("Generated from BOQ"),
});

export async function generatePurchaseRequestsFromBoqAction(
  input: z.input<typeof generateRequestsFromBoqSchema>,
): Promise<
  | { ok: true; createdCount: number; requestCodes: string[] }
  | { ok: false; error: string }
> {
  return userFacing(async () => {
  const me = await requireInternalUser();
  const meId = me.appUser?.id;
  if (!meId) return { ok: false, error: "Not signed in." };
  if (!me.roles.some((r) => isRoleSufficient(r, "procurement_manager"))) {
    return {
      ok: false,
      error: "procurement_manager role required",
    };
  }
  const parsed = generateRequestsFromBoqSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input",
    };
  }
  const organizationId = await requireOrgId();
  const db = requireDb();

  // Pull every BOQ item + section + document in one round-trip so we can
  // inherit projectId from the document.
  const { boqDocuments, boqSections, boqItems } = await import(
    "@/lib/db/schema/boq"
  );
  const rows = await db
    .select({
      item: boqItems,
      section: boqSections,
      document: boqDocuments,
    })
    .from(boqItems)
    .innerJoin(boqSections, eq(boqSections.id, boqItems.sectionId))
    .innerJoin(boqDocuments, eq(boqDocuments.id, boqSections.boqDocumentId))
    .where(
      and(
        // SECURITY: scope BOQ items to the caller org so a foreign boqItemId
        // cannot be copied into a new PR stamped with the caller's org.
        eq(boqItems.organizationId, organizationId),
        eq(boqDocuments.organizationId, organizationId),
        sql`${boqItems.id} IN (${sql.join(
          parsed.data.boqItemIds.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    );

  if (rows.length === 0) {
    return { ok: false, error: "No BOQ items found." };
  }

  const requestCodes: string[] = [];
  for (const r of rows) {
    const requestCode = `PR-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}-${requestCodes.length}`;
    const totalCost =
      r.item.totalMinor != null
        ? BigInt(r.item.totalMinor)
        : BigInt(Math.round(Number(r.item.unitRateMinor)));
    await db.insert(devOsPurchaseRequests).values({
      organizationId,
      requestCode,
      requestedBy: meId,
      projectId: r.document.projectId,
      unitId: null,
      materialName: r.item.description.slice(0, 300),
      materialCategory: r.section.sectionName.slice(0, 100),
      description: `${parsed.data.reasonPrefix} (${r.document.boqCode} · ${r.item.itemCode})`,
      quantity: String(r.item.quantity),
      unitOfMeasure: r.item.unitOfMeasure,
      reason: `${parsed.data.reasonPrefix} (${r.document.boqCode} · ${r.section.sectionName} · ${r.item.itemCode})`.slice(
        0,
        2000,
      ),
      requiredByDate: parsed.data.requiredByDate,
      urgency: parsed.data.urgency,
      estimatedCostMinor: totalCost,
      estimatedCurrency: r.item.rateCurrency,
      preferredSupplierId: null,
      notes: `Generated by aiExecute from BOQ item ${r.item.id}`,
    });
    requestCodes.push(requestCode);
  }

  return {
    ok: true,
    createdCount: requestCodes.length,
    requestCodes,
  };
});
}
