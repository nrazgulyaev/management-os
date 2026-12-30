"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  inventoryItems,
  purchaseOrderLines,
  purchaseOrders,
  purchaseRequestLines,
  purchaseRequests,
  suppliers,
} from "@/lib/db/schema/inventory";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission, type CurrentUserContext } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { applyMovement } from "@/features/inventory/apply-movement";
import {
  PO_TRANSITIONS,
  PR_TRANSITIONS,
  canTransition,
  createPurchaseOrderSchema,
  createPurchaseRequestSchema,
  purchaseOrderIdSchema,
  purchaseOrderLineSchema,
  purchaseRequestIdSchema,
  purchaseRequestLineSchema,
  receivePurchaseOrderLineSchema,
} from "./schema";
import {
  purchaseOrderOwnedByOrg,
  purchaseRequestOwnedByOrg,
} from "./org-scope";
import {
  buildPurchaseOrderCode,
  buildPurchaseRequestCode,
} from "./codes";
import { getPurchaseLimit, refreshOrderTotal, refreshRequestTotal } from "./limit";
import { storePlace, villaPlace } from "./places";
import { latestPrices } from "./prices";
import { aboveLimit, lineSum, orderNeedsYes, splitRange } from "./purchase-pure";
import { nextProcurementCounter } from "./services";
import type { ActionResult } from "@/features/projects/actions";
import { assertRefsInOrg, ForeignReferenceError, type OwnedRefs } from "@/lib/development/server/org-ownership";

/** Thrown inside a transaction to undo it and tell the person why. */
class Refused extends Error {}

/** Null when every posted project / villa / supplier is this company's, else the message to show. */
async function foreignRefError(
  db: NonNullable<ReturnType<typeof getDb>>,
  organizationId: string,
  refs: OwnedRefs,
): Promise<string | null> {
  try {
    await assertRefsInOrg(db, organizationId, refs);
    return null;
  } catch (e) {
    if (e instanceof ForeignReferenceError) return "The selected project, villa or supplier was not found.";
    throw e;
  }
}

// -----------------------------------------------------------------------------
// Purchase requests
// -----------------------------------------------------------------------------

export async function createPurchaseRequestAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("procurement.write");
  const parsed = createPurchaseRequestSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const d = parsed.data;
  const refError = await foreignRefError(db, organizationId, d);
  if (refError) return { ok: false, error: refError };

  const counter = await nextProcurementCounter("PR");
  const requestCode = buildPurchaseRequestCode(counter);

  const [row] = await db
    .insert(purchaseRequests)
    .values({
      organizationId,
      requestCode,
      title: d.title,
      description: d.description && d.description !== "" ? d.description : null,
      priority: d.priority,
      projectId: d.projectId ?? null,
      villaId: d.villaId ?? null,
      supplierId: d.supplierId ?? null,
      requestedBy: me?.id ?? null,
      requiredBy: d.requiredBy && d.requiredBy !== "" ? d.requiredBy : null,
      totalEstimatedMinor: d.totalEstimatedMinor ?? null,
      currency: d.currency && d.currency !== "" ? d.currency : null,
      status: "draft",
    })
    .returning({ id: purchaseRequests.id });

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "procurement.request.create",
    entityType: "purchase_request",
    entityId: row.id,
    after: { requestCode, title: d.title },
  });

  revalidatePath("/dashboard/procurement/requests");
  return { ok: true, redirectTo: `/dashboard/procurement/requests/${row.id}` };
}

/** The company's owner may approve what they asked for themselves; nobody else may above the limit. */
const isBoss = (ctx: CurrentUserContext) => ctx.mode === "demo" || ctx.isSuperAdmin || ctx.isOrgAdmin || ctx.roles.includes("director");

async function transitionPurchaseRequest(
  formData: FormData,
  to: "submitted" | "approved" | "rejected" | "cancelled",
  permission: string,
): Promise<ActionResult> {
  const ctx = await requirePermission(permission);
  const parsed = purchaseRequestIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = ctx.appUser;

  const [before] = await db
    .select()
    .from(purchaseRequests)
    .where(and(eq(purchaseRequests.id, parsed.data.id), purchaseRequestOwnedByOrg(organizationId)))
    .limit(1);
  // Tenant scope: a PR/PO that is not this company's reads as not-found.
  if (!before) {
    return { ok: false, error: "Purchase request not found." };
  }
  if (!canTransition(PR_TRANSITIONS, before.status, to)) {
    return { ok: false, error: `This request is already ${before.status}.` };
  }

  let next: string = to;
  const decided: Partial<typeof purchaseRequests.$inferInsert> = {};
  if (to === "submitted" || to === "approved") {
    const lines = await db.select().from(purchaseRequestLines).where(eq(purchaseRequestLines.requestId, before.id));
    if (lines.length === 0) return { ok: false, error: "Add what has to be bought first." };
    const limit = await getPurchaseLimit(organizationId);
    const above = limit !== null && aboveLimit(limit, before.totalEstimatedMinor ?? 0n, before.currency, lines.some((l) => l.estimatedUnitCostMinor === null || l.currency !== before.currency));
    // Small purchases do not wait for anybody. decided_by stays empty: the limit decided.
    if (to === "submitted" && limit && !above) {
      next = "approved";
      decided.decidedAt = new Date();
    }
    if (to === "approved" && above && before.requestedBy !== null && before.requestedBy === me?.id && !isBoss(ctx)) {
      return { ok: false, error: "This is above the limit, so somebody other than you has to approve it." };
    }
  }
  if (to === "approved" || to === "rejected") {
    decided.decidedAt = new Date();
    decided.decidedBy = me?.id ?? null;
  }

  const done = await db
    .update(purchaseRequests)
    .set({ status: next, ...decided, updatedAt: new Date() })
    .where(and(eq(purchaseRequests.id, before.id), eq(purchaseRequests.status, before.status)))
    .returning({ id: purchaseRequests.id });
  if (done.length === 0) return { ok: false, error: "Somebody has just changed this request. Reload the page." };

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: `procurement.request.${to}`,
    entityType: "purchase_request",
    entityId: parsed.data.id,
    before: { status: before.status },
    after: { status: next },
  });

  revalidatePath("/dashboard/procurement", "layout");
  return { ok: true };
}

export async function submitPurchaseRequestAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return transitionPurchaseRequest(formData, "submitted", "procurement.write");
}
export async function approvePurchaseRequestAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return transitionPurchaseRequest(formData, "approved", "procurement.approve");
}
export async function rejectPurchaseRequestAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return transitionPurchaseRequest(formData, "rejected", "procurement.approve");
}
export async function cancelPurchaseRequestAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return transitionPurchaseRequest(formData, "cancelled", "procurement.write");
}

/**
 * Append a line item to an existing purchase request and refresh the parent's
 * `total_estimated_minor` (sum of line qty × est. unit cost). The line + the
 * recomputed total are stamped with the caller's verified org.
 */
export async function addPurchaseRequestLineAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("procurement.write");
  const parsed = purchaseRequestLineSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the line.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const d = parsed.data;

  const [pr] = await db
    .select()
    .from(purchaseRequests)
    .where(and(eq(purchaseRequests.id, d.requestId), purchaseRequestOwnedByOrg(organizationId)))
    .limit(1);
  // Tenant scope: a PR/PO that is not this company's reads as not-found.
  if (!pr) {
    return { ok: false, error: "Purchase request not found." };
  }
  // After a yes the list is closed, or something else would be bought than was approved.
  if (!["draft", "submitted"].includes(pr.status)) {
    return { ok: false, error: "This request is already decided. Make a new one for the rest." };
  }

  if (d.estimatedUnitCostMinor != null && pr.currency && d.currency && d.currency !== pr.currency) {
    return { ok: false, error: `Prices on this request are in ${pr.currency}.` };
  }
  if (!pr.currency && d.currency) await db.update(purchaseRequests).set({ currency: d.currency }).where(eq(purchaseRequests.id, pr.id));
  const lineOrgId = pr.organizationId ?? organizationId;
  const [line] = await db
    .insert(purchaseRequestLines)
    .values({
      organizationId: lineOrgId,
      requestId: pr.id,
      itemId: d.itemId ?? null,
      description: d.description,
      quantity: String(d.quantity),
      unit: d.unit,
      estimatedUnitCostMinor: d.estimatedUnitCostMinor ?? null,
      currency: pr.currency ?? (d.currency || null),
      notes: d.notes && d.notes !== "" ? d.notes : null,
    })
    .returning({ id: purchaseRequestLines.id });

  const totalEstimatedMinor = await refreshRequestTotal(db, pr.id);

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "procurement.request.add_line",
    entityType: "purchase_request_line",
    entityId: line.id,
    after: {
      requestId: pr.id,
      description: d.description,
      quantity: d.quantity,
      totalEstimatedMinor: totalEstimatedMinor.toString(),
    },
  });

  revalidatePath("/dashboard/procurement/requests");
  revalidatePath(`/dashboard/procurement/requests/${pr.id}`);
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Purchase orders
// -----------------------------------------------------------------------------

/**
 * An approved request becomes one order per supplier. The form may name a supplier for
 * each line (`supplier:<lineId>`); a line without one goes to the supplier of the request.
 */
export async function createPurchaseOrderFromRequestAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const ctx = await requirePermission("procurement.write");
  const parsed = purchaseRequestIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const by = ctx.appUser?.id ?? null;
  const organizationId = await requireOrgId();

  const [pr] = await db
    .select()
    .from(purchaseRequests)
    .where(and(eq(purchaseRequests.id, parsed.data.id), purchaseRequestOwnedByOrg(organizationId)))
    .limit(1);
  // Tenant scope: a PR/PO that is not this company's reads as not-found.
  if (!pr) {
    return { ok: false, error: "Purchase request not found." };
  }
  if (pr.status !== "approved") {
    return { ok: false, error: "Only an approved request can be ordered." };
  }

  const lines = await db.select().from(purchaseRequestLines).where(eq(purchaseRequestLines.requestId, pr.id));
  const chosen = (lineId: string) => {
    const v = formData.get(`supplier:${lineId}`);
    return typeof v === "string" ? v || null : pr.supplierId;
  };
  const groups = new Map<string | null, typeof lines>();
  for (const l of lines) groups.set(chosen(l.id), [...(groups.get(chosen(l.id)) ?? []), l]);
  if (groups.size === 0) return { ok: false, error: "There is nothing on this request." };
  const known = new Set((await db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.organizationId, organizationId))).map((s) => s.id));
  if ([...groups.keys()].some((id) => id !== null && !known.has(id))) return { ok: false, error: "The selected supplier was not found." };
  const prices = await latestPrices(organizationId);

  const made = await db.transaction(async (tx) => {
    const taken = await tx
      .update(purchaseRequests)
      .set({ status: "ordered", updatedAt: new Date() })
      .where(and(eq(purchaseRequests.id, pr.id), eq(purchaseRequests.status, "approved")))
      .returning({ id: purchaseRequests.id });
    if (taken.length === 0) return [];
    const ids: string[] = [];
    for (const [supplierId, group] of groups) {
      const priced = group.map((l) => ({
        line: l,
        price: prices.find((p) => p.itemId === l.itemId && p.supplierId === supplierId && p.currency === (l.currency ?? pr.currency))?.priceMinor ?? l.estimatedUnitCostMinor,
      }));
      const unpriced = group.some((l) => l.estimatedUnitCostMinor === null);
      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          organizationId: pr.organizationId ?? organizationId,
          poCode: buildPurchaseOrderCode(await nextProcurementCounter("PO", tx)),
          requestId: pr.id,
          supplierId,
          projectId: pr.projectId,
          villaId: pr.villaId,
          orderedBy: by,
          currency: pr.currency,
          pays: pr.pays,
          totalMinor: priced.reduce((s, p) => s + lineSum(parseFloat(p.line.quantity), p.price), 0n),
          // Lines approved without a price have no approved sum.
          approvedMinor: unpriced ? null : group.reduce((s, l) => s + lineSum(parseFloat(l.quantity), l.estimatedUnitCostMinor), 0n),
          approvedBy: unpriced ? null : pr.decidedBy,
          approvedAt: unpriced ? null : pr.decidedAt,
          status: "draft",
        })
        .returning({ id: purchaseOrders.id });
      await tx.insert(purchaseOrderLines).values(
        priced.map(({ line: l, price }) => ({
          organizationId: pr.organizationId ?? organizationId,
          purchaseOrderId: po!.id,
          itemId: l.itemId,
          description: l.description,
          quantityOrdered: l.quantity,
          quantityReceived: "0",
          unit: l.unit,
          unitCostMinor: price,
          currency: l.currency ?? pr.currency,
          villaSplit: l.villaSplit,
        })),
      );
      ids.push(po!.id);
    }
    return ids;
  });
  if (made.length === 0) return { ok: false, error: "This request has already been ordered." };

  for (const id of made) {
    await recordAuditEvent({
      actorUserId: by,
      action: "procurement.order.create_from_request",
      entityType: "purchase_order",
      entityId: id,
      after: { requestId: pr.id },
    });
  }

  revalidatePath("/dashboard/procurement", "layout");
  return { ok: true, redirectTo: made.length === 1 ? `/dashboard/procurement/orders/${made[0]}` : "/dashboard/procurement/orders" };
}

export async function createPurchaseOrderAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("procurement.write");
  const parsed = createPurchaseOrderSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const d = parsed.data;
  const refError = await foreignRefError(db, organizationId, d);
  if (refError) return { ok: false, error: refError };
  if (d.requestId) {
    const [pr] = await db
      .select({ id: purchaseRequests.id })
      .from(purchaseRequests)
      .where(and(eq(purchaseRequests.id, d.requestId), purchaseRequestOwnedByOrg(organizationId)))
      .limit(1);
    if (!pr) return { ok: false, error: "Purchase request not found." };
  }

  const counter = await nextProcurementCounter("PO");
  const poCode = buildPurchaseOrderCode(counter);

  const [po] = await db
    .insert(purchaseOrders)
    .values({
      organizationId,
      poCode,
      supplierId: d.supplierId ?? null,
      projectId: d.projectId ?? null,
      villaId: d.villaId ?? null,
      requestId: d.requestId ?? null,
      orderedBy: me?.id ?? null,
      expectedDelivery: d.expectedDelivery && d.expectedDelivery !== "" ? d.expectedDelivery : null,
      currency: d.currency && d.currency !== "" ? d.currency : null,
      notes: d.notes && d.notes !== "" ? d.notes : null,
      status: "draft",
    })
    .returning({ id: purchaseOrders.id });

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "procurement.order.create",
    entityType: "purchase_order",
    entityId: po.id,
    after: { poCode, supplierId: d.supplierId ?? null },
  });

  revalidatePath("/dashboard/procurement/orders");
  return { ok: true, redirectTo: `/dashboard/procurement/orders/${po.id}` };
}

async function transitionPurchaseOrder(
  formData: FormData,
  to: "sent" | "confirmed" | "cancelled",
): Promise<ActionResult> {
  const ctx = await requirePermission("procurement.write");
  const parsed = purchaseOrderIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();

  const [before] = await db
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, parsed.data.id), purchaseOrderOwnedByOrg(organizationId)))
    .limit(1);
  // Tenant scope: a PR/PO that is not this company's reads as not-found.
  if (!before) {
    return { ok: false, error: "Order not found." };
  }
  if (!canTransition(PO_TRANSITIONS, before.status, to)) {
    return { ok: false, error: `This order is already ${before.status.replace(/_/g, " ")}.` };
  }
  if (to === "cancelled" && before.paidMinor !== null) {
    return { ok: false, error: "This order is paid. Take the payment back first." };
  }

  const patch: Partial<typeof purchaseOrders.$inferInsert> = { status: to, updatedAt: new Date() };
  if (to === "sent") {
    const lines = await db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, before.id));
    if (lines.length === 0) return { ok: false, error: "Add what you are buying first." };
    const unpriced = lines.some((l) => l.unitCostMinor === null);
    if (orderNeedsYes(await getPurchaseLimit(organizationId), { totalMinor: before.totalMinor, currency: before.currency, unpriced, approvedMinor: before.approvedMinor })) {
      return { ok: false, error: "This order is above the limit, or costs more than was approved. It needs a yes first." };
    }
    patch.orderedAt = new Date();
    patch.orderedBy = ctx.appUser?.id ?? before.orderedBy;
  }

  const done = await db.update(purchaseOrders).set(patch).where(and(eq(purchaseOrders.id, before.id), eq(purchaseOrders.status, before.status))).returning({ id: purchaseOrders.id });
  if (done.length === 0) return { ok: false, error: "Somebody has just changed this order. Reload the page." };
  await recordAuditEvent({
    actorUserId: ctx.appUser?.id ?? null,
    action: `procurement.order.${to}`,
    entityType: "purchase_order",
    entityId: parsed.data.id,
    before: { status: before.status },
    after: { status: to },
  });

  revalidatePath("/dashboard/procurement", "layout");
  return { ok: true };
}

export async function sendPurchaseOrderAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return transitionPurchaseOrder(formData, "sent");
}
export async function confirmPurchaseOrderAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return transitionPurchaseOrder(formData, "confirmed");
}
export async function cancelPurchaseOrderAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return transitionPurchaseOrder(formData, "cancelled");
}

/** A yes for an order that is above the limit or grew after it was approved. */
export async function approvePurchaseOrderAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const ctx = await requirePermission("procurement.approve");
  const parsed = purchaseOrderIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const by = ctx.appUser?.id ?? null;
  const [po] = await db
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, parsed.data.id), purchaseOrderOwnedByOrg(organizationId)))
    .limit(1);
  if (!po || po.status !== "draft") return { ok: false, error: "There is nothing to approve here." };
  if (po.orderedBy !== null && po.orderedBy === by && !isBoss(ctx)) {
    return { ok: false, error: "This is above the limit, so somebody other than you has to approve it." };
  }
  if (!po.totalMinor) return { ok: false, error: "Enter the prices first." };
  const lines = await db.select({ price: purchaseOrderLines.unitCostMinor }).from(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, po.id));
  if (lines.some((l) => l.price === null)) return { ok: false, error: "Enter the price of every item first." };
  // Only the sum that was on the screen is approved.
  if (formData.get("total") !== po.totalMinor.toString()) return { ok: false, error: "The sum has just changed. Reload the page and look again." };
  await db.update(purchaseOrders).set({ approvedMinor: po.totalMinor, approvedBy: by, approvedAt: new Date(), updatedAt: new Date() }).where(and(eq(purchaseOrders.id, po.id), eq(purchaseOrders.totalMinor, po.totalMinor)));
  await recordAuditEvent({ actorUserId: by, action: "procurement.order.approve", entityType: "purchase_order", entityId: po.id, after: { approvedMinor: po.totalMinor.toString() } });
  revalidatePath("/dashboard/procurement", "layout");
  return { ok: true };
}

const ARRIVES = ["sent", "confirmed", "partially_received"];

/**
 * Goods arrived. Each quantity goes into stock: straight to the villas it was bought for,
 * or to the place that was chosen. All lines of one delivery are taken in together or not at all.
 */
async function takeIn(
  organizationId: string,
  by: string | null,
  purchaseOrderId: string,
  quantities: Map<string, number> | "all",
  toLocationId: string | null,
): Promise<ActionResult> {
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  try {
    await db.transaction(async (tx) => {
      const [po] = await tx
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, purchaseOrderId), purchaseOrderOwnedByOrg(organizationId)))
        .for("update");
      if (!po) throw new Refused("Order not found.");
      if (!ARRIVES.includes(po.status)) throw new Refused(po.status === "draft" ? "Mark the order as sent first." : "This order is closed.");
      const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, po.id));
      if (quantities !== "all" && [...quantities.keys()].some((id) => !lines.some((l) => l.id === id))) throw new Refused("This item is not on the order.");
      const items = new Map((await tx.select().from(inventoryItems).where(eq(inventoryItems.organizationId, organizationId))).map((i) => [i.id, i]));

      let open = 0;
      for (const line of lines) {
        const ordered = parseFloat(line.quantityOrdered);
        const before = parseFloat(line.quantityReceived);
        const quantity = quantities === "all" ? ordered - before : (quantities.get(line.id) ?? 0);
        if (quantity - (ordered - before) > 0.0005) throw new Refused(`"${line.description}": only ${ordered - before} more were ordered.`);
        if (ordered - before - quantity > 0.0005) open += 1;
        if (quantity <= 0) continue;

        const item = line.itemId ? items.get(line.itemId) : undefined;
        // Bought once and not kept in stock (a repair, a delivery): only marked as arrived.
        if (item) {
          const { villas, rest } = toLocationId ? { villas: [], rest: quantity } : splitRange(line.villaSplit, before, before + quantity);
          const places: { id: string; quantity: number }[] = [];
          for (const v of villas) places.push({ id: await villaPlace(tx, organizationId, v.villaId), quantity: v.quantity });
          if (rest > 0) places.push({ id: toLocationId ?? (po.villaId ? await villaPlace(tx, organizationId, po.villaId) : await storePlace(tx, organizationId, po.projectId)), quantity: rest });
          for (const p of places) {
            const r = await applyMovement({
              tx,
              itemId: item.id,
              type: "receive",
              quantity: p.quantity,
              toLocationId: p.id,
              purchaseOrderId: po.id,
              unitCostMinor: line.unitCostMinor ?? item.unitCostMinor ?? null,
              currency: line.unitCostMinor !== null ? line.currency : (item.currency ?? null),
              actorUserId: by,
            });
            if ("error" in r) throw new Refused(r.error);
          }
          // The last price paid is the best guess for the next request.
          if (line.unitCostMinor !== null && line.currency) await tx.update(inventoryItems).set({ unitCostMinor: line.unitCostMinor, currency: line.currency }).where(eq(inventoryItems.id, item.id));
        }
        await tx.update(purchaseOrderLines).set({ quantityReceived: String(before + quantity), updatedAt: new Date() }).where(eq(purchaseOrderLines.id, line.id));
      }
      await tx
        .update(purchaseOrders)
        .set(open === 0 ? { status: "received", receivedAt: new Date(), updatedAt: new Date() } : { status: "partially_received", updatedAt: new Date() })
        .where(eq(purchaseOrders.id, po.id));
    });
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message };
    throw e;
  }
  await recordAuditEvent({
    actorUserId: by,
    action: "procurement.order.receive",
    entityType: "purchase_order",
    entityId: purchaseOrderId,
    after: { quantities: quantities === "all" ? "all" : Object.fromEntries(quantities), toLocationId },
  });
  revalidatePath("/dashboard/procurement", "layout");
  revalidatePath("/dashboard/inventory", "layout");
  return { ok: true };
}

/** One line, or a part of it. Without a place the goods go where they were bought for. */
export async function receivePurchaseOrderLineAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const ctx = await requirePermission("procurement.write");
  const parsed = receivePurchaseOrderLineSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Check the quantity and the place." };
  const d = parsed.data;
  if (d.receivedQuantity <= 0) return { ok: false, error: "How many have arrived?" };
  return takeIn(await requireOrgId(), ctx.appUser?.id ?? null, d.purchaseOrderId, new Map([[d.lineId, d.receivedQuantity]]), d.toLocationId ?? null);
}

/** Everything that was still due has arrived. */
export async function markPurchaseOrderReceivedAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const ctx = await requirePermission("procurement.write");
  const parsed = purchaseOrderIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing id." };
  return takeIn(await requireOrgId(), ctx.appUser?.id ?? null, parsed.data.id, "all", null);
}

/**
 * Append a line item to an existing purchase order and refresh the parent's
 * `total_minor` (sum of ordered qty × unit cost). The line + the recomputed
 * total are stamped with the caller's verified org.
 */
export async function addPurchaseOrderLineAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("procurement.write");
  const parsed = purchaseOrderLineSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the line.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const d = parsed.data;

  const [po] = await db
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, d.purchaseOrderId), purchaseOrderOwnedByOrg(organizationId)))
    .limit(1);
  // Tenant scope: a PR/PO that is not this company's reads as not-found.
  if (!po) {
    return { ok: false, error: "PO not found." };
  }
  if (po.status !== "draft") {
    return { ok: false, error: "The order has already gone to the supplier. Write a new one for the rest." };
  }

  if (d.unitCostMinor != null && po.currency && d.currency && d.currency !== po.currency) {
    return { ok: false, error: `Prices on this order are in ${po.currency}.` };
  }
  if (!po.currency && d.currency) await db.update(purchaseOrders).set({ currency: d.currency }).where(eq(purchaseOrders.id, po.id));
  const lineOrgId = po.organizationId ?? organizationId;
  const [line] = await db
    .insert(purchaseOrderLines)
    .values({
      organizationId: lineOrgId,
      purchaseOrderId: po.id,
      itemId: d.itemId ?? null,
      description: d.description,
      quantityOrdered: String(d.quantityOrdered),
      quantityReceived: "0",
      unit: d.unit,
      unitCostMinor: d.unitCostMinor ?? null,
      currency: po.currency ?? (d.currency || null),
    })
    .returning({ id: purchaseOrderLines.id });

  const totalMinor = await refreshOrderTotal(db, po.id);

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "procurement.order.add_line",
    entityType: "purchase_order_line",
    entityId: line.id,
    after: {
      purchaseOrderId: po.id,
      description: d.description,
      quantityOrdered: d.quantityOrdered,
      totalMinor: totalMinor.toString(),
    },
  });

  revalidatePath("/dashboard/procurement/orders");
  revalidatePath(`/dashboard/procurement/orders/${po.id}`);
  return { ok: true };
}
