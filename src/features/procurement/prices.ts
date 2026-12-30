import "server-only";

import { and, asc, desc, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import type { Tx } from "@/features/inventory/apply-movement";
import { inventoryItems, supplierPrices, suppliers } from "@/lib/db/schema/inventory";

export interface SupplierPrice {
  itemId: string;
  itemName: string;
  unit: string;
  supplierId: string;
  supplierName: string;
  priceMinor: bigint;
  currency: string;
  deliveryDays: number | null;
  note: string | null;
  givenAt: Date;
}

/** The newest price of every supplier for every item, one per currency. */
export async function latestPrices(organizationId: string, db: ReturnType<typeof requireDb> | Tx = requireDb()): Promise<SupplierPrice[]> {
  return db
    .selectDistinctOn([inventoryItems.name, supplierPrices.itemId, supplierPrices.supplierId, supplierPrices.currency], {
      itemId: supplierPrices.itemId,
      itemName: inventoryItems.name,
      unit: inventoryItems.unit,
      supplierId: supplierPrices.supplierId,
      supplierName: suppliers.name,
      priceMinor: supplierPrices.priceMinor,
      currency: supplierPrices.currency,
      deliveryDays: supplierPrices.deliveryDays,
      note: supplierPrices.note,
      givenAt: supplierPrices.createdAt,
    })
    .from(supplierPrices)
    .innerJoin(inventoryItems, eq(inventoryItems.id, supplierPrices.itemId))
    .innerJoin(suppliers, eq(suppliers.id, supplierPrices.supplierId))
    .where(and(eq(supplierPrices.organizationId, organizationId), eq(suppliers.status, "active")))
    .orderBy(asc(inventoryItems.name), supplierPrices.itemId, supplierPrices.supplierId, supplierPrices.currency, desc(supplierPrices.createdAt));
}
