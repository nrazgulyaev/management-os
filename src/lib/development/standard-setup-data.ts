/**
 * Standard Development OS reference data for a new company: the cost-category
 * tree and asset types. These are the same codes the demo company uses (and
 * that reports key on, e.g. LAND_% / MARKETING in the CFO cabinet), so a new
 * company gets the same structure with one click.
 *
 * Pure data, no DB: shared by the installer and its tests.
 */

export type StandardCategory = {
  code: string;
  name: string;
  type: "capex" | "opex" | "sale_income" | "fee_income";
  order: number;
  parent?: string;
  ru?: string;
  id?: string;
};

export const STANDARD_COST_CATEGORIES: readonly StandardCategory[] = [
  { code: "LAND", name: "Land", type: "capex", order: 10, ru: "Земля", id: "Tanah" },
  { code: "LAND_PURCHASE", name: "Land purchase", type: "capex", order: 11, parent: "LAND" },
  { code: "LAND_LEGAL", name: "Land legal fees", type: "capex", order: 12, parent: "LAND" },
  { code: "DESIGN", name: "Design", type: "capex", order: 20, ru: "Проектирование", id: "Desain" },
  { code: "DESIGN_ARCHITECTURE", name: "Architecture", type: "capex", order: 21, parent: "DESIGN" },
  { code: "DESIGN_INTERIOR", name: "Interior design", type: "capex", order: 22, parent: "DESIGN" },
  { code: "DESIGN_LANDSCAPE", name: "Landscape design", type: "capex", order: 23, parent: "DESIGN" },
  { code: "PERMITS", name: "Permits", type: "capex", order: 30, ru: "Разрешения", id: "Izin" },
  { code: "CONSTRUCTION", name: "Construction", type: "capex", order: 40, ru: "Строительство", id: "Konstruksi" },
  { code: "CONSTR_FOUNDATION", name: "Foundation", type: "capex", order: 41, parent: "CONSTRUCTION" },
  { code: "CONSTR_STRUCTURE", name: "Structure", type: "capex", order: 42, parent: "CONSTRUCTION" },
  { code: "CONSTR_FINISHING", name: "Finishing", type: "capex", order: 43, parent: "CONSTRUCTION" },
  { code: "CONSTR_MEP", name: "MEP (M/E/P)", type: "capex", order: 44, parent: "CONSTRUCTION" },
  { code: "MARKETING", name: "Marketing", type: "opex", order: 50, ru: "Маркетинг", id: "Pemasaran" },
  { code: "OPERATIONS", name: "Operations", type: "opex", order: 60, ru: "Операции", id: "Operasional" },
  { code: "OVERHEAD", name: "Overhead", type: "opex", order: 70, ru: "Накладные", id: "Overhead" },
  { code: "FX_LOSS", name: "FX losses", type: "opex", order: 80, ru: "Курсовые потери", id: "Kerugian FX" },
  { code: "INTEREST_EXPENSE", name: "Interest expense", type: "opex", order: 85, ru: "Процентные расходы", id: "Beban bunga" },
  { code: "SALE_INCOME", name: "Sale income", type: "sale_income", order: 90, ru: "Доходы от продаж", id: "Pendapatan penjualan" },
  { code: "FEE_INCOME", name: "Fee income", type: "fee_income", order: 95, ru: "Доходы от услуг", id: "Pendapatan biaya" },
];

export type StandardAssetType = {
  typeKey: string;
  name: string;
  category: string;
  saleable: boolean;
  rentable: boolean;
  revenue: boolean;
  order: number;
};

export const STANDARD_ASSET_TYPES: readonly StandardAssetType[] = [
  { typeKey: "villa", name: "Villa", category: "residential", saleable: true, rentable: true, revenue: true, order: 1 },
  { typeKey: "apartment", name: "Apartment", category: "residential", saleable: true, rentable: true, revenue: true, order: 2 },
  { typeKey: "hotel_room", name: "Hotel Room", category: "hospitality", saleable: false, rentable: true, revenue: true, order: 3 },
  { typeKey: "hotel_suite", name: "Hotel Suite", category: "hospitality", saleable: false, rentable: true, revenue: true, order: 4 },
  { typeKey: "restaurant_table", name: "Restaurant Seat", category: "food_beverage", saleable: false, rentable: true, revenue: true, order: 5 },
  { typeKey: "spa_treatment_room", name: "Spa Treatment Room", category: "wellness", saleable: false, rentable: true, revenue: true, order: 6 },
  { typeKey: "mixed_use_unit", name: "Mixed-Use Unit", category: "mixed_use", saleable: true, rentable: true, revenue: true, order: 7 },
  { typeKey: "retail_space", name: "Retail Space", category: "commercial", saleable: false, rentable: true, revenue: true, order: 8 },
  { typeKey: "office_space", name: "Office Space", category: "commercial", saleable: false, rentable: true, revenue: true, order: 9 },
  { typeKey: "land_parcel", name: "Land Parcel", category: "land", saleable: true, rentable: false, revenue: true, order: 10 },
  { typeKey: "pool", name: "Pool", category: "amenity", saleable: false, rentable: false, revenue: true, order: 11 },
  { typeKey: "common_area", name: "Common Area", category: "amenity", saleable: false, rentable: false, revenue: true, order: 12 },
];

/** Codes missing from `existing`, parents ordered before their children. */
export function missingStandardCategories(
  existingCodes: Iterable<string>,
): StandardCategory[] {
  const have = new Set(existingCodes);
  const missing = STANDARD_COST_CATEGORIES.filter((c) => !have.has(c.code));
  return [
    ...missing.filter((c) => !c.parent),
    ...missing.filter((c) => c.parent),
  ];
}
