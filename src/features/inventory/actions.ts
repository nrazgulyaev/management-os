"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  inventoryCategories,
  inventoryItems,
  inventoryLocations,
  suppliers,
  taskMaterialUsage,
} from "@/lib/db/schema/inventory";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  createInventoryCategorySchema,
  createInventoryItemSchema,
  createInventoryLocationSchema,
  createMovementSchema,
  createSupplierSchema,
  taskMaterialUsageSchema,
} from "./schema";
import { applyMovement } from "./apply-movement";
import type { ActionResult } from "@/features/projects/actions";

const emptyToNull = <T extends Record<string, unknown>>(o: T) => {
  const out: Record<string, unknown> = { ...o };
  for (const k of Object.keys(out)) if (out[k] === "") out[k] = null;
  return out;
};

function categoryKey(name: string): string {
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 60);
  return key.length >= 2 ? key : "kind";
}

// -----------------------------------------------------------------------------
// Suppliers / locations / categories / items
// -----------------------------------------------------------------------------

export async function createSupplierAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("procurement.write");
  const parsed = createSupplierSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();

  const [row] = await db
    .insert(suppliers)
    .values({
      ...(emptyToNull(parsed.data) as typeof suppliers.$inferInsert),
      organizationId,
    })
    .returning({ id: suppliers.id });

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.supplier.create",
    entityType: "supplier",
    entityId: row.id,
    after: { name: parsed.data.name, supplierType: parsed.data.supplierType },
  });

  revalidatePath("/dashboard/inventory/suppliers");
  return { ok: true, redirectTo: "/dashboard/inventory/suppliers" };
}

export async function createInventoryLocationAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const parsed = createInventoryLocationSchema.safeParse(
    Object.fromEntries(formData.entries()),
  );
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();

  const [row] = await db
    .insert(inventoryLocations)
    .values({
      organizationId,
      name: parsed.data.name,
      locationType: parsed.data.locationType,
      description: parsed.data.description && parsed.data.description !== "" ? parsed.data.description : null,
      projectId: parsed.data.projectId ?? null,
      villaId: parsed.data.villaId ?? null,
    })
    .returning({ id: inventoryLocations.id });

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.location.create",
    entityType: "inventory_location",
    entityId: row.id,
    after: { name: parsed.data.name, type: parsed.data.locationType },
  });
  revalidatePath("/dashboard/inventory/locations");
  return { ok: true, redirectTo: "/dashboard/inventory/locations" };
}

export async function createInventoryCategoryAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const parsed = createInventoryCategorySchema.safeParse(
    Object.fromEntries(formData.entries()),
  );
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();

  const [same] = await db
    .select({ id: inventoryCategories.id })
    .from(inventoryCategories)
    .where(
      and(
        eq(inventoryCategories.organizationId, organizationId),
        eq(inventoryCategories.status, "active"),
        sql`lower(${inventoryCategories.name}) = lower(${parsed.data.name})`,
      ),
    )
    .limit(1);
  if (same) return { ok: false, error: "There is already a kind with this name." };

  // The key is unique across all companies, so a taken one gets a tail.
  const base = parsed.data.key ?? categoryKey(parsed.data.name);
  let row: { id: string } | undefined;
  for (const key of [base, `${base.slice(0, 50)}_${crypto.randomUUID().slice(0, 8)}`]) {
    [row] = await db
      .insert(inventoryCategories)
      .values({
        organizationId,
        key,
        name: parsed.data.name,
        parentId: parsed.data.parentId ?? null,
        defaultUnit: parsed.data.defaultUnit,
        isConsumable: parsed.data.isConsumable,
      })
      .onConflictDoNothing()
      .returning({ id: inventoryCategories.id });
    if (row) break;
  }
  if (!row) return { ok: false, error: "That did not work. Try again." };

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.category.create",
    entityType: "inventory_category",
    entityId: row.id,
    after: { key: base, name: parsed.data.name },
  });
  revalidatePath("/dashboard/inventory/categories");
  return { ok: true, redirectTo: "/dashboard/inventory/categories" };
}

export async function createInventoryItemAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const parsed = createInventoryItemSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();

  const d = parsed.data;
  const [row] = await db
    .insert(inventoryItems)
    .values({
      organizationId,
      name: d.name,
      sku: d.sku && d.sku !== "" ? d.sku : null,
      categoryId: d.categoryId ?? null,
      defaultSupplierId: d.defaultSupplierId ?? null,
      unit: d.unit,
      itemType: d.itemType,
      description: d.description && d.description !== "" ? d.description : null,
      brand: d.brand && d.brand !== "" ? d.brand : null,
      model: d.model && d.model !== "" ? d.model : null,
      barcode: d.barcode && d.barcode !== "" ? d.barcode : null,
      reorderPoint: d.reorderPoint !== undefined ? String(d.reorderPoint) : null,
      reorderQuantity: d.reorderQuantity !== undefined ? String(d.reorderQuantity) : null,
      unitCostMinor: d.unitCostMinor ?? null,
      currency: d.currency && d.currency !== "" ? d.currency : null,
      ownerChargeable: d.ownerChargeable,
      trackSerial: d.trackSerial,
    })
    .onConflictDoNothing()
    .returning({ id: inventoryItems.id });
  if (!row) return { ok: false, error: "Another item already has this code." };

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.item.create",
    entityType: "inventory_item",
    entityId: row.id,
    after: { name: d.name, itemType: d.itemType, unit: d.unit },
  });

  revalidatePath("/dashboard/inventory/items");
  return { ok: true, redirectTo: `/dashboard/inventory/items/${row.id}` };
}

// -----------------------------------------------------------------------------
// Stage 10.E.1 — Update + archive (CRUD completeness rollout).
//
// Audit found `Add but no Edit/Delete` on inventory list pages. These
// actions close the gap. Archive is soft-delete (status -> "archived")
// — the schema's status text column already defaults to "active", so
// no migration needed.
// -----------------------------------------------------------------------------

interface IdActionInput {
  id: string;
}

// ---- Suppliers ----

export async function updateSupplierAction(
  input: IdActionInput,
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("procurement.write");
  const parsed = createSupplierSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [row] = await db
    .update(suppliers)
    .set(emptyToNull(parsed.data) as Partial<typeof suppliers.$inferInsert>)
    .where(and(eq(suppliers.id, input.id), eq(suppliers.organizationId, organizationId)))
    .returning({ id: suppliers.id });
  if (!row) return { ok: false, error: "Supplier not found." };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.supplier.update",
    entityType: "supplier",
    entityId: input.id,
    after: { name: parsed.data.name, supplierType: parsed.data.supplierType },
  });
  revalidatePath("/dashboard/inventory/suppliers");
  return { ok: true };
}

export async function archiveSupplierAction(input: IdActionInput): Promise<ActionResult> {
  await requirePermission("procurement.write");
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [row] = await db
    .update(suppliers)
    .set({ status: "archived" })
    .where(and(eq(suppliers.id, input.id), eq(suppliers.organizationId, organizationId)))
    .returning({ id: suppliers.id });
  if (!row) return { ok: false, error: "Supplier not found." };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.supplier.archive",
    entityType: "supplier",
    entityId: input.id,
    after: { status: "archived" },
  });
  revalidatePath("/dashboard/inventory/suppliers");
  return { ok: true };
}

// ---- Inventory locations ----

export async function updateInventoryLocationAction(
  input: IdActionInput,
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const parsed = createInventoryLocationSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [row] = await db
    .update(inventoryLocations)
    .set({
      ...(emptyToNull(parsed.data) as Partial<typeof inventoryLocations.$inferInsert>),
      // "For all villas" clears the place; a form without these boxes changes nothing.
      ...(formData.has("projectId") ? { projectId: parsed.data.projectId ?? null } : {}),
      ...(formData.has("villaId") ? { villaId: parsed.data.villaId ?? null } : {}),
    })
    .where(and(eq(inventoryLocations.id, input.id), eq(inventoryLocations.organizationId, organizationId)))
    .returning({ id: inventoryLocations.id });
  if (!row) return { ok: false, error: "Location not found." };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.location.update",
    entityType: "inventory_location",
    entityId: input.id,
    after: { name: parsed.data.name, locationType: parsed.data.locationType },
  });
  revalidatePath("/dashboard/inventory/locations");
  return { ok: true };
}

export async function archiveInventoryLocationAction(input: IdActionInput): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [row] = await db
    .update(inventoryLocations)
    .set({ status: "archived" })
    .where(and(eq(inventoryLocations.id, input.id), eq(inventoryLocations.organizationId, organizationId)))
    .returning({ id: inventoryLocations.id });
  if (!row) return { ok: false, error: "Location not found." };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.location.archive",
    entityType: "inventory_location",
    entityId: input.id,
    after: { status: "archived" },
  });
  revalidatePath("/dashboard/inventory/locations");
  return { ok: true };
}

// ---- Inventory categories ----

export async function updateInventoryCategoryAction(
  input: IdActionInput,
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const parsed = createInventoryCategorySchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [row] = await db
    .update(inventoryCategories)
    .set(emptyToNull({ ...parsed.data, key: undefined }) as Partial<typeof inventoryCategories.$inferInsert>)
    .where(and(eq(inventoryCategories.id, input.id), eq(inventoryCategories.organizationId, organizationId)))
    .returning({ id: inventoryCategories.id });
  if (!row) return { ok: false, error: "Category not found." };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.category.update",
    entityType: "inventory_category",
    entityId: input.id,
    after: { name: parsed.data.name },
  });
  revalidatePath("/dashboard/inventory/categories");
  return { ok: true };
}

export async function archiveInventoryCategoryAction(input: IdActionInput): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [row] = await db
    .update(inventoryCategories)
    .set({ status: "archived" })
    .where(and(eq(inventoryCategories.id, input.id), eq(inventoryCategories.organizationId, organizationId)))
    .returning({ id: inventoryCategories.id });
  if (!row) return { ok: false, error: "Category not found." };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.category.archive",
    entityType: "inventory_category",
    entityId: input.id,
    after: { status: "archived" },
  });
  revalidatePath("/dashboard/inventory/categories");
  return { ok: true };
}

// ---- Inventory items ----

export async function updateInventoryItemAction(
  input: IdActionInput,
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const parsed = createInventoryItemSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const d = parsed.data;

  // DATA-LOSS FIX: the kebab Edit modal (inventory-row-actions.tsx → fieldsFor("item"))
  // only sends name/sku/itemType/unit/brand/description, but Zod `.default()` /
  // `.transform()` leave the omitted columns defined-as-undefined (or defaulted
  // booleans). The old `.set()` enumerated EVERY column, so editing a name wiped
  // category/defaultSupplier/model/barcode/reorder*/unitCost/currency and reset
  // ownerChargeable=true / trackSerial=false. Build a PARTIAL update: only touch a
  // column when its form field was actually submitted (present in the FormData).
  const submitted = (name: string) => formData.has(name);
  const set: Partial<typeof inventoryItems.$inferInsert> = {};
  if (submitted("name")) set.name = d.name;
  if (submitted("sku")) set.sku = d.sku && d.sku !== "" ? d.sku : null;
  if (submitted("categoryId")) set.categoryId = d.categoryId ?? null;
  if (submitted("defaultSupplierId")) set.defaultSupplierId = d.defaultSupplierId ?? null;
  if (submitted("unit")) set.unit = d.unit;
  if (submitted("itemType")) set.itemType = d.itemType;
  if (submitted("description")) set.description = d.description && d.description !== "" ? d.description : null;
  if (submitted("brand")) set.brand = d.brand && d.brand !== "" ? d.brand : null;
  if (submitted("model")) set.model = d.model && d.model !== "" ? d.model : null;
  if (submitted("barcode")) set.barcode = d.barcode && d.barcode !== "" ? d.barcode : null;
  if (submitted("reorderPoint")) set.reorderPoint = d.reorderPoint !== undefined ? String(d.reorderPoint) : null;
  if (submitted("reorderQuantity")) set.reorderQuantity = d.reorderQuantity !== undefined ? String(d.reorderQuantity) : null;
  if (submitted("unitCostMinor")) set.unitCostMinor = d.unitCostMinor ?? null;
  if (submitted("currency")) set.currency = d.currency && d.currency !== "" ? d.currency : null;
  if (submitted("ownerChargeable")) set.ownerChargeable = d.ownerChargeable;
  if (submitted("trackSerial")) set.trackSerial = d.trackSerial;

  if (Object.keys(set).length === 0) {
    return { ok: false, error: "No changes submitted." };
  }

  const [row] = await db
    .update(inventoryItems)
    .set(set)
    .where(and(eq(inventoryItems.id, input.id), eq(inventoryItems.organizationId, organizationId)))
    .returning({ id: inventoryItems.id });
  if (!row) return { ok: false, error: "Item not found." };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.item.update",
    entityType: "inventory_item",
    entityId: input.id,
    after: { name: d.name, itemType: d.itemType, unit: d.unit },
  });
  revalidatePath("/dashboard/inventory/items");
  return { ok: true };
}

export async function archiveInventoryItemAction(input: IdActionInput): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [row] = await db
    .update(inventoryItems)
    .set({ status: "archived" })
    .where(and(eq(inventoryItems.id, input.id), eq(inventoryItems.organizationId, organizationId)))
    .returning({ id: inventoryItems.id });
  if (!row) return { ok: false, error: "Item not found." };
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.item.archive",
    entityType: "inventory_item",
    entityId: input.id,
    after: { status: "archived" },
  });
  revalidatePath("/dashboard/inventory/items");
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Public movement actions
// -----------------------------------------------------------------------------

export async function createInventoryMovementAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const parsed = createMovementSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const me = await getCurrentAppUser();
  const d = parsed.data;

  const result = await applyMovement({
    itemId: d.itemId,
    type: d.movementType,
    quantity: d.quantity,
    fromLocationId: d.fromLocationId,
    toLocationId: d.toLocationId,
    reason: d.reason && d.reason !== "" ? d.reason : null,
    taskId: d.taskId,
    checklistItemId: d.checklistItemId,
    damageReportId: d.damageReportId,
    purchaseOrderId: d.purchaseOrderId,
    unitCostMinor: d.unitCostMinor ?? null,
    currency: d.currency && d.currency !== "" ? d.currency : null,
    allowNegative: d.allowNegative,
    actorUserId: me?.id ?? null,
  });
  if ("error" in result) return { ok: false, error: result.error };

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: `inventory.movement.${d.movementType}`,
    entityType: "inventory_movement",
    entityId: result.movementId,
    after: {
      itemId: d.itemId,
      quantity: d.quantity,
      from: d.fromLocationId ?? null,
      to: d.toLocationId ?? null,
    },
  });

  revalidatePath("/dashboard/inventory/movements");
  revalidatePath("/dashboard/inventory");
  revalidatePath("/dashboard/inventory/stock");
  return { ok: true, redirectTo: "/dashboard/inventory/movements" };
}

// Convenience wrappers — same Zod schema, different defaults / permissions.
export const receiveInventoryAction = createInventoryMovementAction;
export const transferInventoryAction = createInventoryMovementAction;
export const writeOffInventoryAction = createInventoryMovementAction;

export async function adjustInventoryAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("inventory.adjust");
  formData.set("movementType", "adjust");
  return createInventoryMovementAction(_prev, formData);
}

// -----------------------------------------------------------------------------
// Task material usage
// -----------------------------------------------------------------------------

export async function consumeInventoryForTaskAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return createTaskMaterialUsageAction(_prev, formData);
}

export async function createTaskMaterialUsageAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("inventory.write");
  const parsed = taskMaterialUsageSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the form.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const d = parsed.data;

  // Pull item (scoped to the caller's org) to capture unit cost / currency.
  // applyMovement re-validates org too — this also stops a cross-org cost read.
  const [item] = await db
    .select()
    .from(inventoryItems)
    .where(and(eq(inventoryItems.id, d.itemId), eq(inventoryItems.organizationId, organizationId)))
    .limit(1);
  if (!item) return { ok: false, error: "Item not found." };

  const movement = await applyMovement({
    itemId: d.itemId,
    type: "consume",
    quantity: d.quantity,
    fromLocationId: d.locationId,
    taskId: d.taskId,
    reason: d.notes && d.notes !== "" ? d.notes : null,
    unitCostMinor: item.unitCostMinor ?? null,
    currency: item.currency ?? null,
    actorUserId: me?.id ?? null,
  });
  if ("error" in movement) return { ok: false, error: movement.error };

  const [usage] = await db
    .insert(taskMaterialUsage)
    .values({
      organizationId,
      taskId: d.taskId,
      itemId: d.itemId,
      locationId: d.locationId,
      quantity: String(d.quantity),
      unitCostMinor: item.unitCostMinor ?? null,
      currency: item.currency ?? null,
      movementId: movement.movementId,
      notes: d.notes && d.notes !== "" ? d.notes : null,
      createdBy: me?.id ?? null,
    })
    .returning({ id: taskMaterialUsage.id });

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "inventory.task_material_usage.create",
    entityType: "task_material_usage",
    entityId: usage.id,
    after: { taskId: d.taskId, itemId: d.itemId, quantity: d.quantity },
  });

  revalidatePath(`/dashboard/operations/tasks/${d.taskId}`);
  revalidatePath(`/field/tasks/${d.taskId}`);
  revalidatePath("/dashboard/inventory/movements");
  return { ok: true };
}
