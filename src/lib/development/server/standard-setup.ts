/**
 * Installs the standard Development OS reference data (cost categories +
 * asset types) for ONE company, and resolves a company's own asset type.
 *
 * Internal helpers, not RPCs (no "use server"): callers authorize and pass
 * the session's organizationId. Idempotent — only missing codes are inserted
 * (codes are unique per company since migration 0203).
 */

import { and, eq } from "drizzle-orm";
import type { getDb } from "@/lib/db/client";
import { assetTypes } from "@/lib/db/schema/asset-types";
import { devCostCategories } from "@/lib/db/schema/dev-finance";
import {
  STANDARD_ASSET_TYPES,
  missingStandardCategories,
} from "@/lib/development/standard-setup-data";

type Db = NonNullable<ReturnType<typeof getDb>>;
// Accept a transaction too.
type DbLike = Pick<Db, "select" | "insert">;

export type StandardSetupResult = {
  categoriesAdded: number;
  assetTypesAdded: number;
};

export async function installStandardSetup(
  db: DbLike,
  organizationId: string,
): Promise<StandardSetupResult> {
  const existingCats = await db
    .select({ id: devCostCategories.id, code: devCostCategories.categoryCode })
    .from(devCostCategories)
    .where(eq(devCostCategories.organizationId, organizationId));
  const idByCode = new Map(existingCats.map((c) => [c.code, c.id]));

  let categoriesAdded = 0;
  for (const c of missingStandardCategories(idByCode.keys())) {
    const parentId = c.parent ? idByCode.get(c.parent) ?? null : null;
    const translations =
      c.ru || c.id ? { en: c.name, ...(c.ru ? { ru: c.ru } : {}), ...(c.id ? { id: c.id } : {}) } : null;
    const [row] = await db
      .insert(devCostCategories)
      .values({
        organizationId,
        categoryCode: c.code,
        parentCategoryId: parentId,
        displayName: c.name,
        displayNameTranslations: translations,
        categoryType: c.type,
        displayOrder: c.order,
      })
      .onConflictDoNothing()
      .returning({ id: devCostCategories.id });
    if (row) {
      idByCode.set(c.code, row.id);
      categoriesAdded += 1;
    }
  }

  const existingTypes = await db
    .select({ typeKey: assetTypes.typeKey })
    .from(assetTypes)
    .where(eq(assetTypes.organizationId, organizationId));
  const haveTypes = new Set(existingTypes.map((t) => t.typeKey));
  const missingTypes = STANDARD_ASSET_TYPES.filter((t) => !haveTypes.has(t.typeKey));
  let assetTypesAdded = 0;
  if (missingTypes.length > 0) {
    const inserted = await db
      .insert(assetTypes)
      .values(
        missingTypes.map((t) => ({
          organizationId,
          typeKey: t.typeKey,
          displayName: t.name,
          assetCategory: t.category,
          isSaleable: t.saleable,
          isRentable: t.rentable,
          isRevenueGenerating: t.revenue,
          displayOrder: t.order,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: assetTypes.id });
    assetTypesAdded = inserted.length;
  }

  return { categoriesAdded, assetTypesAdded };
}

/**
 * The company's OWN asset type with this key, created from the standard list
 * when missing. Never returns another company's row (the old villa-create
 * path picked up the demo company's 'villa' type).
 */
export async function ensureOrgAssetTypeId(
  db: DbLike,
  organizationId: string,
  typeKey: string,
): Promise<string | null> {
  const find = async () => {
    const [row] = await db
      .select({ id: assetTypes.id })
      .from(assetTypes)
      .where(
        and(
          eq(assetTypes.organizationId, organizationId),
          eq(assetTypes.typeKey, typeKey),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  };
  const existing = await find();
  if (existing) return existing;
  const std = STANDARD_ASSET_TYPES.find((t) => t.typeKey === typeKey);
  if (!std) return null;
  await db
    .insert(assetTypes)
    .values({
      organizationId,
      typeKey: std.typeKey,
      displayName: std.name,
      assetCategory: std.category,
      isSaleable: std.saleable,
      isRentable: std.rentable,
      isRevenueGenerating: std.revenue,
      displayOrder: std.order,
    })
    .onConflictDoNothing();
  return find();
}
