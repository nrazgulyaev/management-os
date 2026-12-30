import "server-only";

import { eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { purchaseLimits, purchaseOrderLines, purchaseOrders, purchaseRequestLines, purchaseRequests } from "@/lib/db/schema/inventory";
import type { Tx } from "@/features/inventory/apply-movement";
import { lineSum, type Limit } from "./purchase-pure";

type Db = ReturnType<typeof requireDb> | Tx;

/** Null when the company has set no limit: then every request waits for a yes. */
export async function getPurchaseLimit(organizationId: string): Promise<Limit | null> {
  const [row] = await requireDb().select({ amountMinor: purchaseLimits.amountMinor, currency: purchaseLimits.currency }).from(purchaseLimits).where(eq(purchaseLimits.organizationId, organizationId));
  return row ?? null;
}

export async function refreshRequestTotal(db: Db, requestId: string): Promise<bigint> {
  const lines = await db.select().from(purchaseRequestLines).where(eq(purchaseRequestLines.requestId, requestId));
  const total = lines.reduce((s, l) => s + lineSum(parseFloat(l.quantity), l.estimatedUnitCostMinor), 0n);
  await db.update(purchaseRequests).set({ totalEstimatedMinor: total, updatedAt: new Date() }).where(eq(purchaseRequests.id, requestId));
  return total;
}

export async function refreshOrderTotal(db: Db, orderId: string): Promise<bigint> {
  const lines = await db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, orderId));
  const total = lines.reduce((s, l) => s + lineSum(parseFloat(l.quantityOrdered), l.unitCostMinor), 0n);
  await db.update(purchaseOrders).set({ totalMinor: total, updatedAt: new Date() }).where(eq(purchaseOrders.id, orderId));
  return total;
}
