"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { specifications } from "@/lib/db/schema/specifications";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { userFacing } from "@/lib/errors/user-error-pure";

const SPEC_CATEGORIES = [
  "wall_finish",
  "floor_finish",
  "ceiling_finish",
  "paint",
  "tile",
  "stone",
  "wood",
  "metal",
  "glass",
  "plumbing_fixture",
  "electrical_fixture",
  "lighting",
  "door_window",
  "hardware",
  "appliance",
  "furniture",
  "landscape",
  "pool",
  "mep",
  "structural",
  "other",
] as const;

const createSchema = z.object({
  specCode: z.string().min(1),
  specName: z.string().min(1),
  description: z.string().min(1),
  specCategory: z.enum(SPEC_CATEGORIES),
  brand: z.string().nullable().optional(),
  modelNumber: z.string().nullable().optional(),
  colorCode: z.string().nullable().optional(),
  dimensions: z.string().nullable().optional(),
  finishType: z.string().nullable().optional(),
  applicableStandards: z.array(z.string()).optional(),
  toleranceSpecifications: z.string().nullable().optional(),
  preferredVendorId: z.string().uuid().nullable().optional(),
  alternativeVendorIds: z.array(z.string().uuid()).default([]),
  notes: z.string().nullable().optional(),
});

function specificationValues(
  parsed: z.infer<typeof createSchema>,
  organizationId: string,
  createdBy: string | null,
): typeof specifications.$inferInsert {
  return {
    organizationId,
    specCode: parsed.specCode,
    specName: parsed.specName,
    description: parsed.description,
    specCategory: parsed.specCategory,
    brand: parsed.brand ?? null,
    modelNumber: parsed.modelNumber ?? null,
    colorCode: parsed.colorCode ?? null,
    dimensions: parsed.dimensions ?? null,
    finishType: parsed.finishType ?? null,
    applicableStandards: parsed.applicableStandards ?? null,
    toleranceSpecifications: parsed.toleranceSpecifications ?? null,
    preferredVendorId: parsed.preferredVendorId ?? null,
    alternativeVendorIds: parsed.alternativeVendorIds,
    notes: parsed.notes ?? null,
    createdBy,
  };
}

export async function createSpecification(
  input: z.input<typeof createSchema>,
) {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = createSchema.parse(input);
  const db = requireDb();
  const [row] = await db
    .insert(specifications)
    .values(specificationValues(parsed, organizationId, ctx.appUser?.id ?? null))
    .returning();
  return row;
});
}

const updateSchema = z.object({
  id: z.string().uuid(),
  specName: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  brand: z.string().nullable().optional(),
  modelNumber: z.string().nullable().optional(),
  colorCode: z.string().nullable().optional(),
  dimensions: z.string().nullable().optional(),
  finishType: z.string().nullable().optional(),
  applicableStandards: z.array(z.string()).optional(),
  toleranceSpecifications: z.string().nullable().optional(),
  preferredVendorId: z.string().uuid().nullable().optional(),
  notes: z.string().nullable().optional(),
});

/**
 * Edits the rich specification fields the thin create form omits
 * (dimensions, finish type, applicable standards, tolerances, preferred
 * vendor, notes — plus name/description/brand). Org-scoped + permission
 * gated; only the supplied keys are written so partial edits don't wipe
 * untouched columns.
 */
export async function updateSpecification(
  input: z.input<typeof updateSchema>,
) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = updateSchema.parse(input);
  const db = requireDb();

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (parsed.specName !== undefined) updates.specName = parsed.specName;
  if (parsed.description !== undefined) updates.description = parsed.description;
  if (parsed.brand !== undefined) updates.brand = parsed.brand ?? null;
  if (parsed.modelNumber !== undefined)
    updates.modelNumber = parsed.modelNumber ?? null;
  if (parsed.colorCode !== undefined)
    updates.colorCode = parsed.colorCode ?? null;
  if (parsed.dimensions !== undefined)
    updates.dimensions = parsed.dimensions ?? null;
  if (parsed.finishType !== undefined)
    updates.finishType = parsed.finishType ?? null;
  if (parsed.applicableStandards !== undefined)
    updates.applicableStandards = parsed.applicableStandards;
  if (parsed.toleranceSpecifications !== undefined)
    updates.toleranceSpecifications = parsed.toleranceSpecifications ?? null;
  if (parsed.preferredVendorId !== undefined)
    updates.preferredVendorId = parsed.preferredVendorId ?? null;
  if (parsed.notes !== undefined) updates.notes = parsed.notes ?? null;

  const [row] = await db
    .update(specifications)
    .set(updates)
    .where(
      and(
        eq(specifications.id, parsed.id),
        eq(specifications.organizationId, organizationId),
      ),
    )
    .returning();
  if (!row) {
    throw new Error("updateSpecification: spec not found in your organization");
  }
  return row;
});
}

const supersedeSchema = z.object({
  oldSpecificationId: z.string().uuid(),
  newSpecInput: createSchema,
});

export async function supersedeSpecification(
  input: z.input<typeof supersedeSchema>,
) {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = supersedeSchema.parse(input);
  const db = requireDb();
  // PROD-6 (F5): the replacement used to be inserted through the OUTER db
  // handle (createSpecification), so a failed retire left an orphan active
  // spec. Both writes now run on the transaction, and the old spec must be
  // in the caller's org.
  return db.transaction(async (tx) => {
    const [newRow] = await tx
      .insert(specifications)
      .values(specificationValues(parsed.newSpecInput, organizationId, ctx.appUser?.id ?? null))
      .returning();
    const retired = await tx
      .update(specifications)
      .set({ isActive: false, supersededBy: newRow!.id })
      .where(
        and(
          eq(specifications.id, parsed.oldSpecificationId),
          eq(specifications.organizationId, organizationId),
        ),
      )
      .returning({ id: specifications.id });
    if (retired.length === 0) {
      throw new Error("specification to supersede not found in your organization");
    }
    return newRow!;
  });
});
}

export async function deactivateSpecification(input: { id: string }) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  const [row] = await db
    .update(specifications)
    .set({ isActive: false })
    .where(
      and(
        eq(specifications.id, input.id),
        eq(specifications.organizationId, organizationId),
      ),
    )
    .returning();
  return row;
});
}
