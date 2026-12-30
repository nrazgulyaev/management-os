/** Stock in plain words. The keys are the ones the server accepts, see features/inventory/schema.ts. */

export const SUPPLIER_KIND: Record<string, string> = {
  general: "A bit of everything",
  linens: "Linen and towels",
  toiletries: "Soap and shampoo",
  chemicals: "Cleaning products",
  food_beverage: "Food and drinks",
  maintenance: "Repairs",
  electrical: "Electrics",
  plumbing: "Plumbing",
  furniture: "Furniture",
  construction: "Building materials",
  service: "Services",
};

export const PLACE_KIND: Record<string, string> = {
  warehouse: "Main store",
  villa_storage: "Cupboard in a villa",
  housekeeping_cart: "Cleaning cart",
  maintenance_room: "Workshop",
  supplier: "At the supplier",
  disposal: "To throw away",
};

export const ITEM_KIND: Record<string, string> = {
  consumable: "Runs out",
  linen: "Linen",
  towel: "Towels",
  amenity: "For the guest",
  chemical: "Cleaning product",
  spare_part: "Spare part",
  equipment: "Equipment",
  furniture: "Furniture",
  appliance: "Appliance",
  tool: "Tool",
};

export const said = (words: Record<string, string>, key: string) => words[key] ?? key.replace(/_/g, " ");

export const options = (words: Record<string, string>) => Object.entries(words).map(([value, label]) => ({ value, label }));

export interface Option {
  id: string;
  label: string;
}
