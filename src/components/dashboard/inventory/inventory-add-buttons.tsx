"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { EntityFormModal } from "@/components/ui/primitives";
import type { ActionResult } from "@/features/projects/actions";
import { createInventoryCategoryAction, createInventoryItemAction, createInventoryLocationAction, createSupplierAction } from "@/features/inventory/actions";
import { inventoryFields, inventoryFormData, type InventoryChoices } from "./inventory-fields";
import type { InventoryEntityKind } from "./inventory-row-actions";

const ADD: Record<InventoryEntityKind, { label: string; about: string; start: Record<string, unknown>; act: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult> }> = {
  supplier: { label: "Add a supplier", about: "A company or a person you buy from.", start: { supplierType: "general" }, act: createSupplierAction },
  location: { label: "Add a place", about: "A store, a cupboard in a villa, a cart or a workshop.", start: { locationType: "warehouse", at: "" }, act: createInventoryLocationAction },
  category: { label: "Add a kind", about: "Kinds keep a long list of items in order.", start: { defaultUnit: "pcs", isConsumable: true }, act: createInventoryCategoryAction },
  item: { label: "Add an item", about: "Set the amount at which it is time to buy, and the stock page reminds you.", start: { itemType: "consumable", unit: "pcs", ownerChargeable: true }, act: createInventoryItemAction },
};

function AddButton({ kind, choices, className = "btn btn-primary" }: { kind: InventoryEntityKind; choices?: InventoryChoices; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const router = useRouter();
  const { label, about, start, act } = ADD[kind];
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      <EntityFormModal
        open={open}
        onOpenChange={setOpen}
        title={label}
        description={about}
        width={kind === "item" ? "lg" : "md"}
        fields={inventoryFields(kind, choices)}
        initialValues={start}
        submitLabel="Add"
        onSubmit={async (values) => {
          const res = await act(null, inventoryFormData(kind, values, choices));
          if (!res.ok) throw new Error(res.error);
          router.refresh();
        }}
      />
    </>
  );
}

interface AddProps extends InventoryChoices {
  className?: string;
}

export const AddSupplierButton = ({ className }: AddProps) => <AddButton kind="supplier" className={className} />;
export const AddInventoryLocationButton = ({ className, ...choices }: AddProps) => <AddButton kind="location" choices={choices} className={className} />;
export const AddInventoryCategoryButton = ({ className }: AddProps) => <AddButton kind="category" className={className} />;
export const AddInventoryItemButton = ({ className, ...choices }: AddProps) => <AddButton kind="item" choices={choices} className={className} />;
