// Not a "use server" module: movements are applied only from actions that have
// already checked the caller's permission.
import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  inventoryItems,
  inventoryLocations,
  inventoryMovements,
  inventoryStockLevels,
} from "@/lib/db/schema/inventory";
import { operationTasks } from "@/lib/db/schema/operations";
import { requireOrgId } from "@/features/auth/require-org";
import { buildMovementCode } from "./codes";
import { asNumber, deltasFor, validateMovementShape, wouldGoNegative, type MovementType } from "./stock";
import { nextMovementCounter } from "./services";

// -----------------------------------------------------------------------------
// Stock movement helpers
// -----------------------------------------------------------------------------

/**
 * Apply a stock movement transactionally: insert the movement row, upsert
 * the affected stock_levels, optionally check for negative stock. Returns
 * the new movement id or an error string.
 */
export async function applyMovement(input: {
  itemId: string;
  type: MovementType;
  quantity: number;
  fromLocationId?: string | null;
  toLocationId?: string | null;
  reason?: string | null;
  taskId?: string | null;
  checklistItemId?: string | null;
  damageReportId?: string | null;
  purchaseOrderId?: string | null;
  unitCostMinor?: bigint | null;
  currency?: string | null;
  allowNegative?: boolean;
  actorUserId?: string | null;
}): Promise<{ movementId: string } | { error: string }> {
  const db = getDb();
  if (!db) return { error: "Database is not configured." };

  // TENANCY: every movement-mutating action funnels through here. Verify the
  // item + any referenced locations belong to the caller's org (a cross-org id
  // reads as not-found) and stamp the org on the movement. This single guard
  // covers create/receive/transfer/write-off/adjust/consume + count + PO
  // receipt, all of which call applyMovement.
  const organizationId = await requireOrgId();
  const [orgItem] = await db
    .select({ id: inventoryItems.id })
    .from(inventoryItems)
    .where(and(eq(inventoryItems.id, input.itemId), eq(inventoryItems.organizationId, organizationId)))
    .limit(1);
  if (!orgItem) return { error: "Item not found." };
  if (input.taskId) {
    const [task] = await db
      .select({ id: operationTasks.id })
      .from(operationTasks)
      .where(and(eq(operationTasks.id, input.taskId), eq(operationTasks.organizationId, organizationId)))
      .limit(1);
    if (!task) return { error: "Task not found." };
  }
  for (const locId of [input.fromLocationId, input.toLocationId]) {
    if (locId) {
      const [loc] = await db
        .select({ id: inventoryLocations.id })
        .from(inventoryLocations)
        .where(and(eq(inventoryLocations.id, locId), eq(inventoryLocations.organizationId, organizationId)))
        .limit(1);
      if (!loc) return { error: "Location not found." };
    }
  }

  const shapeError = validateMovementShape({
    type: input.type,
    quantity: input.quantity,
    fromLocationId: input.fromLocationId,
    toLocationId: input.toLocationId,
  });
  if (shapeError) return { error: shapeError };

  const delta = deltasFor(input.type, input.quantity);

  // Pre-flight negative-stock check on the from-location.
  if (input.fromLocationId && delta.fromDelta < 0) {
    const [stock] = await db
      .select()
      .from(inventoryStockLevels)
      .where(
        and(
          eq(inventoryStockLevels.itemId, input.itemId),
          eq(inventoryStockLevels.locationId, input.fromLocationId),
        ),
      )
      .limit(1);
    const currentQty = asNumber(stock?.quantity);
    if (wouldGoNegative(currentQty, delta, input.allowNegative ?? false)) {
      return {
        error: `Insufficient stock at source (${currentQty} available, ${Math.abs(delta.fromDelta)} required).`,
      };
    }
  }

  // Mint a movement code.
  const counter = await nextMovementCounter();
  const movementCode = buildMovementCode(counter);

  const [movement] = await db
    .insert(inventoryMovements)
    .values({
      organizationId,
      movementCode,
      itemId: input.itemId,
      movementType: input.type,
      quantity: String(input.quantity),
      fromLocationId: input.fromLocationId ?? null,
      toLocationId: input.toLocationId ?? null,
      reason: input.reason ?? null,
      taskId: input.taskId ?? null,
      checklistItemId: input.checklistItemId ?? null,
      damageReportId: input.damageReportId ?? null,
      purchaseOrderId: input.purchaseOrderId ?? null,
      unitCostMinor: input.unitCostMinor ?? null,
      currency: input.currency ?? null,
      createdBy: input.actorUserId ?? null,
    })
    .returning({ id: inventoryMovements.id });

  // Upsert stock levels for both legs (when applicable). Pass the verified
  // organizationId so new stock_levels rows are stamped with the caller's org
  // — an unstamped (NULL-org) row would be invisible to the org-scoped Stock
  // list + item-detail readers (listStockLevels filters eq(org)).
  await upsertStockLevel(db, organizationId, input.itemId, input.fromLocationId ?? null, delta.fromDelta);
  await upsertStockLevel(db, organizationId, input.itemId, input.toLocationId ?? null, delta.toDelta);

  return { movementId: movement.id };
}

async function upsertStockLevel(
  db: NonNullable<ReturnType<typeof getDb>>,
  organizationId: string,
  itemId: string,
  locationId: string | null,
  delta: number,
) {
  if (!locationId || delta === 0) return;

  const [existing] = await db
    .select()
    .from(inventoryStockLevels)
    .where(
      and(
        eq(inventoryStockLevels.organizationId, organizationId),
        eq(inventoryStockLevels.itemId, itemId),
        eq(inventoryStockLevels.locationId, locationId),
      ),
    )
    .limit(1);

  if (!existing) {
    await db.insert(inventoryStockLevels).values({
      organizationId,
      itemId,
      locationId,
      quantity: String(delta),
    });
    return;
  }

  const newQty = asNumber(existing.quantity) + delta;
  await db
    .update(inventoryStockLevels)
    .set({ quantity: String(newQty), updatedAt: new Date() })
    .where(eq(inventoryStockLevels.id, existing.id));
}
