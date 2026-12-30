/** Kinds of expense, who carries them, and how both are stored on a line. */

export const EXPENSE_TYPES: Record<string, string> = {
  utilities: "Utilities",
  electricity: "Electricity",
  water: "Water",
  internet: "Internet",
  gas: "Gas",
  cleaning: "Cleaning",
  laundry: "Laundry",
  toiletries: "Toiletries",
  pool: "Pool",
  garden: "Garden",
  pest_control: "Pest control",
  maintenance: "Maintenance",
  repair: "Repairs",
  damage: "Damage",
  extra_service: "Services for the owner",
  capex: "Large purchases",
  renovation: "Renovation",
  linen_replacement: "New linen",
  towel_replacement: "New towels",
  equipment: "Equipment",
  staff_allocation: "Staff",
  security: "Security",
  software: "Software",
  marketing: "Marketing",
  transport: "Transport",
  other: "Other",
};

export function expenseTypeName(type: string): string {
  const name = EXPENSE_TYPES[type] ?? type.replace(/_/g, " ").trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export const BEARERS = {
  owner: "The villa's owner",
  pool: "All owners of a rental pool",
  shared: "All owners of the complex",
  company: "Our company",
} as const;
export type Bearer = keyof typeof BEARERS;
export const BEARER_KEYS = Object.keys(BEARERS) as [Bearer, ...Bearer[]];

/** The columns that make a line reach one owner, the owners of a pool or of the complex, or nobody but us. A pool line also needs `villaPoolId`. */
export function bearerColumns(bearer: Bearer) {
  if (bearer === "company") return { costBearer: "management", allocationScope: "company", ownerChargeable: false } as const;
  if (bearer === "shared") return { costBearer: "shared_pool", allocationScope: "project_pool", ownerChargeable: true } as const;
  if (bearer === "pool") return { costBearer: "shared_pool", allocationScope: "rental_pool", ownerChargeable: true } as const;
  return { costBearer: "owner", allocationScope: "villa", ownerChargeable: true } as const;
}

export function bearerOf(costBearer: string, ownerChargeable: boolean, inPool = false): Bearer {
  if (inPool) return "pool";
  if (costBearer === "management" || !ownerChargeable) return "company";
  return costBearer === "shared_pool" ? "shared" : "owner";
}
