import type { EntityFormField } from "@/components/ui/primitives";
import { ITEM_KIND, PLACE_KIND, SUPPLIER_KIND, options, type Option } from "@/components/inventory/words";
import { parseMoneyToMinor } from "@/lib/money";
import type { InventoryEntityKind } from "./inventory-row-actions";

type Field = EntityFormField<Record<string, unknown>>;

/** What the lists in the forms are filled with. */
export interface InventoryChoices {
  categories?: Option[];
  suppliers?: Option[];
  complexes?: Option[];
  villas?: Option[];
}

const pick = (none: string, list: Option[] = []) => [{ value: "", label: none }, ...list.map((o) => ({ value: o.id, label: o.label }))];

/** One list of fields for adding and for changing, so that both offer only what the server takes. */
export function inventoryFields(kind: InventoryEntityKind, c: InventoryChoices = {}): Field[] {
  if (kind === "supplier") {
    return [
      { name: "name", label: "Name", required: true, span: 2, placeholder: "Bali Linen Co." },
      { name: "supplierType", label: "What they sell", type: "select", options: options(SUPPLIER_KIND) },
      { name: "country", label: "Country" },
      { name: "phone", label: "Phone", type: "tel" },
      { name: "email", label: "Email", type: "email" },
      { name: "notes", label: "Note for the team", type: "textarea", span: 2 },
    ];
  }
  if (kind === "location") {
    return [
      { name: "name", label: "Name", required: true, span: 2, placeholder: "Main store" },
      { name: "locationType", label: "What kind of place", type: "select", options: options(PLACE_KIND) },
      {
        name: "at",
        label: "Where it is",
        type: "select",
        options: [
          { value: "", label: "For all villas" },
          ...(c.complexes ?? []).map((p) => ({ value: `p:${p.id}`, label: `${p.label}, the whole complex` })),
          ...(c.villas ?? []).map((v) => ({ value: `v:${v.id}`, label: v.label })),
        ],
      },
      { name: "description", label: "Note for the team", type: "textarea", span: 2, placeholder: "The key is with security" },
    ];
  }
  if (kind === "category") {
    return [
      { name: "name", label: "Name", required: true, span: 2, placeholder: "Bed linen" },
      { name: "defaultUnit", label: "Counted in", required: true, placeholder: "pcs" },
      { name: "isConsumable", label: "Does it run out?", type: "checkbox", helper: "Yes, it is used up and bought again" },
    ];
  }
  return [
    { name: "name", label: "Name", required: true, span: 2, placeholder: "Bath towel, white, large" },
    { name: "itemType", label: "What it is", type: "select", options: options(ITEM_KIND) },
    { name: "unit", label: "Counted in", required: true, placeholder: "pcs" },
    { name: "categoryId", label: "Kind", type: "select", options: pick("Not sorted", c.categories) },
    { name: "defaultSupplierId", label: "Usual supplier", type: "select", options: pick("Not chosen", c.suppliers) },
    { name: "reorderPoint", label: "Buy when this many are left", type: "number", validate: notBelowZero },
    { name: "reorderQuantity", label: "How many to buy at a time", type: "number", validate: notBelowZero },
    { name: "price", label: "Price of one", placeholder: "85,000", validate: isPrice },
    {
      name: "currency",
      label: "Currency",
      type: "select",
      options: [
        { value: "", label: "Not chosen" },
        { value: "IDR", label: "Rupiah" },
        { value: "USD", label: "US dollars" },
        { value: "EUR", label: "Euros" },
      ],
      validate: (v, row) => (row.price && !v ? "Say which currency the price is in" : null),
    },
    { name: "ownerChargeable", label: "Who pays", type: "checkbox", helper: "The villa's owner pays for it" },
    { name: "brand", label: "Brand" },
    { name: "sku", label: "Our code", placeholder: "TOWEL-W-L" },
    { name: "description", label: "Note for the team", type: "textarea", span: 2 },
  ];
}

const notBelowZero = (v: unknown) => (v !== "" && v != null && Number(v) < 0 ? "This cannot be below zero" : null);

function isPrice(v: unknown): string | null {
  if (v == null || String(v).trim() === "") return null;
  try {
    return parseMoneyToMinor(String(v)) < 0n ? "The price cannot be below zero" : null;
  } catch {
    return "Write the price as a number";
  }
}

/** Only the boxes of the form go to the server: it leaves alone what it was not sent. */
export function inventoryFormData(kind: InventoryEntityKind, values: Record<string, unknown>, c: InventoryChoices = {}): FormData {
  const fd = new FormData();
  for (const { name } of inventoryFields(kind, c)) {
    const v = values[name];
    if (name === "price") fd.set("unitCostMinor", v == null || String(v).trim() === "" ? "" : String(parseMoneyToMinor(String(v))));
    else if (name === "at") {
      const at = String(v ?? "");
      fd.set("projectId", at.startsWith("p:") ? at.slice(2) : "");
      fd.set("villaId", at.startsWith("v:") ? at.slice(2) : "");
    } else fd.set(name, v == null ? "" : String(v));
  }
  return fd;
}
