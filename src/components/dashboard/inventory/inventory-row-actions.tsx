/**
 * Stage 10.E.1 — Inventory list-page row actions.
 *
 * Drop-in client wrapper used by the 4 inventory list pages
 * (suppliers, locations, categories, items). Fields: inventory-fields.ts. Renders a kebab menu
 * with Edit (opens EntityFormModal) and Archive (opens
 * ArchiveConfirmDialog) on each row. Action wiring is generic over
 * the entity kind via a discriminated `kind` prop.
 *
 * Inventory movements are intentionally NOT in this list — they're
 * event-sourced; reverse via a counter-movement, not an edit/delete.
 */
"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil, Archive } from "lucide-react";
import {
  RowActionsMenu,
  EntityFormModal,
  ArchiveConfirmDialog,
} from "@/components/ui/primitives";
import {
  archiveInventoryCategoryAction,
  archiveInventoryItemAction,
  archiveInventoryLocationAction,
  archiveSupplierAction,
  updateInventoryCategoryAction,
  updateInventoryItemAction,
  updateInventoryLocationAction,
  updateSupplierAction,
} from "@/features/inventory/actions";
import { inventoryFields, inventoryFormData, type InventoryChoices } from "./inventory-fields";

export type InventoryEntityKind = "supplier" | "location" | "category" | "item";

interface SupplierRow {
  id: string;
  name: string;
  supplierType: string;
  email: string | null;
  phone: string | null;
  country: string | null;
  notes?: string | null;
}

interface LocationRow {
  id: string;
  name: string;
  locationType: string;
  /** `v:` and a villa, `p:` and a complex, or nothing. */
  at: string;
  description: string | null;
}

interface CategoryRow {
  id: string;
  name: string;
  defaultUnit: string;
  isConsumable: boolean | null;
}

interface ItemRow {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  itemType: string;
  description: string | null;
  brand: string | null;
  categoryId: string | null;
  defaultSupplierId: string | null;
  reorderPoint: number | null;
  reorderQuantity: number | null;
  /** As people write it, not in cents. */
  price: string;
  currency: string | null;
  ownerChargeable: boolean;
}

type AnyRow = SupplierRow | LocationRow | CategoryRow | ItemRow;

export interface InventoryRowActionsProps {
  kind: InventoryEntityKind;
  row: AnyRow;
  /** What the lists in the form are filled with. */
  choices?: InventoryChoices;
  /** When false the menu items render disabled; default true. */
  canWrite?: boolean;
}

const ENTITY: Record<InventoryEntityKind, string> = { supplier: "supplier", location: "place", category: "kind", item: "item" };

export function InventoryRowActions({
  kind,
  row,
  choices,
  canWrite = true,
}: InventoryRowActionsProps) {
  const [editOpen, setEditOpen] = React.useState(false);
  const [archiveOpen, setArchiveOpen] = React.useState(false);
  const router = useRouter();

  const fields = React.useMemo(() => inventoryFields(kind, choices), [kind, choices]);
  const initial = row as unknown as Record<string, unknown>;

  async function onSubmit(values: Record<string, unknown>) {
    const fd = inventoryFormData(kind, values, choices);
    let result;
    if (kind === "supplier") result = await updateSupplierAction({ id: row.id }, null, fd);
    else if (kind === "location")
      result = await updateInventoryLocationAction({ id: row.id }, null, fd);
    else if (kind === "category")
      result = await updateInventoryCategoryAction({ id: row.id }, null, fd);
    else result = await updateInventoryItemAction({ id: row.id }, null, fd);
    if (!result.ok) throw new Error(result.error);
    router.refresh();
  }

  async function onArchive() {
    let result;
    if (kind === "supplier") result = await archiveSupplierAction({ id: row.id });
    else if (kind === "location")
      result = await archiveInventoryLocationAction({ id: row.id });
    else if (kind === "category")
      result = await archiveInventoryCategoryAction({ id: row.id });
    else result = await archiveInventoryItemAction({ id: row.id });
    if (!result.ok) throw new Error(result.error);
    router.refresh();
  }

  return (
    <>
      <RowActionsMenu
        actions={[
          {
            id: "edit",
            label: "Edit",
            icon: Pencil,
            permitted: canWrite,
            onSelect: () => setEditOpen(true),
          },
          {
            id: "archive",
            label: "Archive",
            icon: Archive,
            tone: "danger",
            permitted: canWrite,
            separatorBefore: true,
            onSelect: () => setArchiveOpen(true),
          },
        ]}
      />
      <EntityFormModal
        open={editOpen}
        onOpenChange={setEditOpen}
        title={`Change the ${ENTITY[kind]}`}
        width={kind === "item" ? "lg" : "md"}
        fields={fields}
        initialValues={initial}
        onSubmit={onSubmit}
        submitLabel="Save"
      />
      <ArchiveConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        onConfirm={onArchive}
        entityName={"name" in row ? String(row.name) : undefined}
      />
    </>
  );
}
