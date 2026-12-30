"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { expenseLines } from "@/lib/db/schema/finance";
import { inventoryItems, purchaseLimits, purchaseOrderLines, purchaseOrders, purchaseRequestLines, purchaseRequests } from "@/lib/db/schema/inventory";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { createSignedDownloadUrl, createSignedUploadToken } from "@/features/attachments/storage";
import { sanitizeFilename } from "@/features/attachments/schema";
import { bearerColumns } from "@/features/expenses/expense-types";
import { sheetProjects, sheetVillas } from "@/features/expenses/queries";
import { findLockingPeriod } from "@/features/finance/validation";
import { baliDate } from "@/lib/stay-dates";
import type { ActionResult } from "@/features/projects/actions";
import { refreshOrderTotal, refreshRequestTotal } from "./limit";
import { purchaseOrderOwnedByOrg, purchaseRequestOwnedByOrg } from "./org-scope";
import { PAYS_KEYS, costParts, cutSplit, expenseTypeOf } from "./purchase-pure";

const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
class Refused extends Error {}
const uuid = z.string().uuid();

async function actor(permission: string) {
  const ctx = await requirePermission(permission);
  return { organizationId: await requireOrgId(), by: ctx.appUser?.id ?? null };
}
function refresh() {
  revalidatePath("/dashboard/procurement", "layout");
  revalidatePath("/dashboard/finance", "layout");
}

const lineSchema = z.object({
  kind: z.enum(["request", "order"]),
  lineId: uuid,
  quantity: z.number().min(0).max(1_000_000),
  priceMinor: z.string().regex(/^\d{0,15}$/),
});

/** Changes how many and at what price while the paper is still open. Zero takes the line off. */
export async function changePurchaseLineAction(input: z.input<typeof lineSchema>): Promise<ActionResult> {
  const { organizationId, by } = await actor("procurement.write");
  const parsed = lineSchema.safeParse(input);
  if (!parsed.success) return no("Check the number and the price.");
  const { kind, lineId, quantity } = parsed.data;
  const price = parsed.data.priceMinor === "" ? null : BigInt(parsed.data.priceMinor);
  const db = requireDb();
  try {
    await db.transaction(async (tx) => {
      if (kind === "request") {
        const [row] = await tx
          .select({ line: purchaseRequestLines, status: purchaseRequests.status, id: purchaseRequests.id })
          .from(purchaseRequestLines)
          .innerJoin(purchaseRequests, eq(purchaseRequests.id, purchaseRequestLines.requestId))
          .where(and(eq(purchaseRequestLines.id, lineId), purchaseRequestOwnedByOrg(organizationId)))
          .for("update");
        if (!row) throw new Refused("This line was not found.");
        if (!["draft", "submitted"].includes(row.status)) throw new Refused("This request is already decided.");
        if (quantity === 0) await tx.delete(purchaseRequestLines).where(eq(purchaseRequestLines.id, lineId));
        else await tx.update(purchaseRequestLines).set({ quantity: String(quantity), estimatedUnitCostMinor: price, villaSplit: cutSplit(row.line.villaSplit, quantity) }).where(eq(purchaseRequestLines.id, lineId));
        await refreshRequestTotal(tx, row.id);
      } else {
        const [row] = await tx
          .select({ line: purchaseOrderLines, status: purchaseOrders.status, id: purchaseOrders.id })
          .from(purchaseOrderLines)
          .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
          .where(and(eq(purchaseOrderLines.id, lineId), purchaseOrderOwnedByOrg(organizationId)))
          .for("update");
        if (!row) throw new Refused("This line was not found.");
        if (row.status !== "draft") throw new Refused("The order has already gone to the supplier.");
        if (quantity === 0) await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.id, lineId));
        else await tx.update(purchaseOrderLines).set({ quantityOrdered: String(quantity), unitCostMinor: price, villaSplit: cutSplit(row.line.villaSplit, quantity), updatedAt: new Date() }).where(eq(purchaseOrderLines.id, lineId));
        await refreshOrderTotal(tx, row.id);
      }
      await recordAuditEvent({ organizationId, actorUserId: by, action: `procurement.${kind}.change_line`, entityType: `purchase_${kind}_line`, entityId: lineId, after: { quantity, priceMinor: price?.toString() ?? null } });
    });
  } catch (e) {
    if (e instanceof Refused) return no(e.message);
    throw e;
  }
  refresh();
  return { ok: true };
}

const limitSchema = z.object({ amountMinor: z.string().regex(/^\d{0,15}$/), currency: z.string().regex(/^[A-Z]{3}$/) });

/** Only somebody who may approve sets the limit. An empty sum removes it. */
export async function savePurchaseLimitAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const ctx = await requirePermission("procurement.approve");
  if (!(ctx.isSuperAdmin || ctx.isOrgAdmin || ctx.roles.includes("director") || ctx.roles.includes("finance_manager"))) return no("The owner of the company sets the limit.");
  const organizationId = await requireOrgId();
  const by = ctx.appUser?.id ?? null;
  const parsed = limitSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return no("Write the sum in figures.");
  const db = requireDb();
  if (parsed.data.amountMinor === "") await db.delete(purchaseLimits).where(eq(purchaseLimits.organizationId, organizationId));
  else {
    const set = { amountMinor: BigInt(parsed.data.amountMinor), currency: parsed.data.currency, updatedBy: by, updatedAt: new Date() };
    await db.insert(purchaseLimits).values({ organizationId, ...set }).onConflictDoUpdate({ target: purchaseLimits.organizationId, set });
  }
  await recordAuditEvent({ organizationId, actorUserId: by, action: "procurement.limit.save", entityType: "organization", entityId: organizationId, after: parsed.data });
  refresh();
  return { ok: true };
}

const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"];

/** The photo goes straight from the phone to the private store; this only gives the address to send it to. */
export async function receiptUploadAction(orderId: string, fileName: string, type: string): Promise<{ ok: true; url: string; path: string } | { ok: false; error: string }> {
  const { organizationId } = await actor("procurement.write");
  if (!uuid.safeParse(orderId).success) return no("Order not found.");
  if (!RECEIPT_TYPES.includes(type)) return no("The receipt has to be a photo or a PDF.");
  const [po] = await requireDb().select({ id: purchaseOrders.id }).from(purchaseOrders).where(and(eq(purchaseOrders.id, orderId), purchaseOrderOwnedByOrg(organizationId)));
  if (!po) return no("Order not found.");
  const upload = await createSignedUploadToken(`purchases/${orderId}/${randomUUID()}-${sanitizeFilename(String(fileName).slice(0, 120))}`);
  return upload ? { ok: true, url: upload.signedUrl, path: upload.path } : no("Files cannot be saved right now. Save the payment without the receipt and add it later.");
}

/** Adds or replaces the receipt of an order that is already paid. */
export async function attachReceiptAction(orderId: string, path: string, name: string): Promise<ActionResult> {
  const { organizationId, by } = await actor("procurement.write");
  if (!uuid.safeParse(orderId).success || !String(path).startsWith(`purchases/${orderId}/`)) return no("Order not found.");
  const done = await requireDb().update(purchaseOrders).set({ receiptPath: path, receiptName: String(name).slice(0, 200), updatedAt: new Date() }).where(and(eq(purchaseOrders.id, orderId), purchaseOrderOwnedByOrg(organizationId))).returning({ id: purchaseOrders.id });
  if (done.length === 0) return no("Order not found.");
  await recordAuditEvent({ organizationId, actorUserId: by, action: "procurement.order.receipt", entityType: "purchase_order", entityId: orderId, after: { path } });
  refresh();
  return { ok: true };
}

export async function receiptLinkAction(orderId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const { organizationId } = await actor("procurement.read");
  if (!uuid.safeParse(orderId).success) return no("Order not found.");
  const [po] = await requireDb().select({ path: purchaseOrders.receiptPath }).from(purchaseOrders).where(and(eq(purchaseOrders.id, orderId), purchaseOrderOwnedByOrg(organizationId)));
  const link = po?.path ? await createSignedDownloadUrl(po.path) : null;
  return link ? { ok: true, url: link.url } : no("The receipt could not be opened.");
}

const paySchema = z.object({
  orderId: uuid,
  paidMinor: z.string().regex(/^\d{1,15}$/).transform(BigInt).refine((v) => v > 0n),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  method: z.enum(["transfer", "cash", "card", "other"]),
  pays: z.enum(PAYS_KEYS),
  projectId: z.literal("").transform(() => null).or(uuid).nullish(),
  receiptPath: z.string().max(400).optional(),
  receiptName: z.string().max(200).optional(),
});

/** Records the payment and puts the cost where it belongs: owners, the complex, or us. */
export async function payPurchaseOrderAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const { organizationId, by } = await actor("procurement.write");
  const parsed = paySchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return no("Write how much was paid and when.");
  const d = parsed.data;
  if (d.paidOn > baliDate()) return no("The date of payment is in the future.");
  if (d.receiptPath && !d.receiptPath.startsWith(`purchases/${d.orderId}/`)) return no("The receipt belongs to another order.");
  const db = requireDb();
  const [mine, complexes, lock] = await Promise.all([sheetVillas(organizationId), sheetProjects(organizationId), findLockingPeriod(db, d.paidOn, organizationId)]);
  if (lock && d.pays !== "store") return no(`${lock.label} is closed in Finance, so a cost cannot be added to it.`);

  try {
    await db.transaction(async (tx) => {
      const [po] = await tx
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, d.orderId), purchaseOrderOwnedByOrg(organizationId)))
        .for("update");
      if (!po) throw new Refused("Order not found.");
      if (po.paidMinor !== null) throw new Refused("This order is already paid.");
      if (["draft", "cancelled"].includes(po.status)) throw new Refused("Mark the order as sent first.");
      if (!po.currency) throw new Refused("The order has no currency. Enter a price first.");

      const lines = await tx
        .select({ line: purchaseOrderLines, itemType: inventoryItems.itemType, itemId: inventoryItems.id })
        .from(purchaseOrderLines)
        .leftJoin(inventoryItems, eq(inventoryItems.id, purchaseOrderLines.itemId))
        .where(eq(purchaseOrderLines.purchaseOrderId, po.id));

      if (d.pays !== "store") {
        const projectId = d.projectId ?? po.projectId ?? mine.find((v) => v.id === po.villaId)?.projectId ?? null;
        if (projectId && !complexes.some((p) => p.id === projectId) && projectId !== po.projectId) throw new Refused("Complex not found.");
        if (d.pays === "shared" && !projectId) throw new Refused("Say which complex this is for.");
        const cost = costParts(
          lines.map(({ line, itemType }) => ({ description: line.description, quantity: parseFloat(line.quantityOrdered), unitMinor: line.unitCostMinor, expenseType: expenseTypeOf(itemType), split: line.villaSplit })),
          d.paidMinor,
          d.pays,
          po.villaId,
        );
        if ("error" in cost) throw new Refused(cost.error);
        await tx.insert(expenseLines).values(
          cost.parts.map((p) => ({
            villaId: p.villaId,
            projectId: p.villaId ? (mine.find((v) => v.id === p.villaId)?.projectId ?? projectId) : projectId,
            expenseType: p.expenseType,
            description: `${po.poCode}: ${p.what}`.slice(0, 280),
            amountMinor: p.amountMinor,
            currency: po.currency!,
            expenseDate: d.paidOn,
            ...bearerColumns(d.pays as "owner" | "shared" | "company"),
            purchaseOrderId: po.id,
            createdBy: by,
          })),
        );
        // Paid for here, so the same things must not be billed again when they are used.
        const ids = lines.flatMap((l) => (l.itemId ? [l.itemId] : []));
        if (ids.length > 0) await tx.update(inventoryItems).set({ ownerChargeable: false }).where(and(inArray(inventoryItems.id, ids), eq(inventoryItems.organizationId, organizationId)));
      }
      await tx
        .update(purchaseOrders)
        .set({ pays: d.pays, paidMinor: d.paidMinor, paidOn: d.paidOn, paidBy: by, payMethod: d.method, projectId: po.projectId ?? d.projectId ?? null, ...(d.receiptPath ? { receiptPath: d.receiptPath, receiptName: d.receiptName ?? null } : {}), updatedAt: new Date() })
        .where(eq(purchaseOrders.id, po.id));
    });
  } catch (e) {
    if (e instanceof Refused) return no(e.message);
    throw e;
  }
  await recordAuditEvent({ organizationId, actorUserId: by, action: "procurement.order.pay", entityType: "purchase_order", entityId: d.orderId, after: { ...d, paidMinor: d.paidMinor.toString() } });
  refresh();
  return { ok: true };
}

/** A payment entered by mistake: the costs are cancelled with it. The receipt and the history stay. */
export async function undoPaymentAction(orderId: string): Promise<ActionResult> {
  const { organizationId, by } = await actor("procurement.approve");
  if (!uuid.safeParse(orderId).success) return no("Order not found.");
  const db = requireDb();
  let was: string | null = null;
  try {
    await db.transaction(async (tx) => {
      const [po] = await tx
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, orderId), purchaseOrderOwnedByOrg(organizationId)))
        .for("update");
      if (!po || po.paidMinor === null || !po.paidOn) throw new Refused("This order is not paid.");
      const lock = await findLockingPeriod(db, po.paidOn, organizationId);
      if (lock && po.pays !== "store") throw new Refused(`${lock.label} is closed in Finance, so its costs cannot change.`);
      was = po.paidMinor.toString();
      await tx.update(expenseLines).set({ status: "voided", updatedAt: new Date() }).where(and(eq(expenseLines.purchaseOrderId, po.id), eq(expenseLines.status, "posted")));
      await tx.update(purchaseOrders).set({ paidMinor: null, paidOn: null, paidBy: null, payMethod: null, updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id));
    });
  } catch (e) {
    if (e instanceof Refused) return no(e.message);
    throw e;
  }
  await recordAuditEvent({ organizationId, actorUserId: by, action: "procurement.order.undo_payment", entityType: "purchase_order", entityId: orderId, before: { paidMinor: was } });
  refresh();
  return { ok: true };
}
