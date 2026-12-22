"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { assetTypes } from "@/lib/db/schema/asset-types";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { userFacing } from "@/lib/errors/user-error-pure";

const CATEGORIES = [
  "residential",
  "hospitality",
  "food_beverage",
  "wellness",
  "mixed_use",
  "commercial",
  "land",
  "amenity",
  "other",
] as const;

const createTypeSchema = z.object({
  typeKey: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string().nullable().optional(),
  assetCategory: z.enum(CATEGORIES),
  isSaleable: z.boolean().default(true),
  isRentable: z.boolean().default(false),
  isRevenueGenerating: z.boolean().default(true),
  iconKey: z.string().nullable().optional(),
});

export async function createAssetType(
  input: z.input<typeof createTypeSchema>,
) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = createTypeSchema.parse(input);
  const db = requireDb();
  const [row] = await db
    .insert(assetTypes)
    .values({
      organizationId,
      typeKey: parsed.typeKey,
      displayName: parsed.displayName,
      description: parsed.description ?? null,
      assetCategory: parsed.assetCategory,
      isSaleable: parsed.isSaleable,
      isRentable: parsed.isRentable,
      isRevenueGenerating: parsed.isRevenueGenerating,
      iconKey: parsed.iconKey ?? null,
    })
    .returning();
  return row;
});
}

/**
 * Stage 6.P0.6 — update editable fields. `typeKey` is intentionally
 * omitted from the update schema: it's the stable lookup handle used
 * by foreign keys (villa.asset_type_id), so it never changes once set.
 */
const updateTypeSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  assetCategory: z.enum(CATEGORIES).optional(),
  isSaleable: z.boolean().optional(),
  isRentable: z.boolean().optional(),
  isRevenueGenerating: z.boolean().optional(),
  iconKey: z.string().nullable().optional(),
});

export async function updateAssetType(input: z.input<typeof updateTypeSchema>) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = updateTypeSchema.parse(input);
  const db = requireDb();
  const { id, ...rest } = parsed;
  const updates: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) updates[k] = v;
  }
  if (Object.keys(updates).length === 0) return null;
  updates.updatedAt = new Date();
  const [row] = await db
    .update(assetTypes)
    .set(updates as never)
    .where(
      and(
        eq(assetTypes.id, id),
        eq(assetTypes.organizationId, organizationId),
      ),
    )
    .returning();
  return row ?? null;
});
}

export async function deactivateAssetType(input: { id: string }) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  const [row] = await db
    .update(assetTypes)
    .set({ isActive: false })
    .where(
      and(
        eq(assetTypes.id, input.id),
        eq(assetTypes.organizationId, organizationId),
      ),
    )
    .returning();
  return row ?? null;
});
}
