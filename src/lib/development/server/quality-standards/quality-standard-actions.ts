"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireDb } from "@/lib/db/client";
import { qualityStandards } from "@/lib/db/schema/method-quality";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { userFacing } from "@/lib/errors/user-error-pure";

const createSchema = z.object({
  standardCode: z.string().min(1),
  title: z.string().min(1),
  description: z.string().nullable().optional(),
  category: z.string().min(1),
  acceptanceCriteria: z.string().min(1),
  measurementMethod: z.string().nullable().optional(),
  toleranceSpecification: z
    .object({
      dimension: z.string(),
      tolerance: z.string(),
      unit: z.string().optional(),
    })
    .nullable()
    .optional(),
  industryStandardsReference: z.array(z.string()).optional(),
  applicableSpecifications: z.array(z.string().uuid()).default([]),
  applicableMethodStatements: z.array(z.string().uuid()).default([]),
  notes: z.string().nullable().optional(),
});

export async function createQualityStandard(
  input: z.input<typeof createSchema>,
) {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const parsed = createSchema.parse(input);
  const db = requireDb();
  // HF-5: quality_standards is multi-tenant (migration 0072).
  const organizationId = await requireOrgId();
  const [row] = await db
    .insert(qualityStandards)
    .values({
      organizationId,
      standardCode: parsed.standardCode,
      title: parsed.title,
      description: parsed.description ?? null,
      category: parsed.category,
      acceptanceCriteria: parsed.acceptanceCriteria,
      measurementMethod: parsed.measurementMethod ?? null,
      toleranceSpecification: parsed.toleranceSpecification ?? null,
      industryStandardsReference: parsed.industryStandardsReference ?? null,
      applicableSpecifications: parsed.applicableSpecifications,
      applicableMethodStatements: parsed.applicableMethodStatements,
      notes: parsed.notes ?? null,
      createdBy: ctx.appUser?.id ?? null,
    })
    .returning();
  return row;
});
}

export async function deactivateQualityStandard(input: { id: string }) {
  return userFacing(async () => {
  await requireInternalUser();
  const db = requireDb();
  // HF-5: scope UPDATE by organization_id.
  const organizationId = await requireOrgId();
  const [row] = await db
    .update(qualityStandards)
    .set({ isActive: false })
    .where(
      and(
        eq(qualityStandards.id, input.id),
        eq(qualityStandards.organizationId, organizationId),
      ),
    )
    .returning();
  return row;
});
}

const updateSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().max(4000).nullable().optional(),
  category: z.string().trim().min(1, "Category is required").max(80),
  acceptanceCriteria: z.string().trim().min(1, "Acceptance criteria are required").max(8000),
  measurementMethod: z.string().max(2000).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
});

/**
 * PROD-6 (F2) — quality standards were create-only. Edits the descriptive
 * fields in place (the code stays immutable: QA/QC inspections reference it).
 */
export async function updateQualityStandard(
  input: z.input<typeof updateSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const d = parsed.data;
  const db = requireDb();
  const [row] = await db
    .update(qualityStandards)
    .set({
      title: d.title,
      description: d.description?.trim() || null,
      category: d.category,
      acceptanceCriteria: d.acceptanceCriteria,
      measurementMethod: d.measurementMethod?.trim() || null,
      notes: d.notes?.trim() || null,
      updatedAt: new Date(),
    })
    .where(and(eq(qualityStandards.id, d.id), eq(qualityStandards.organizationId, organizationId)))
    .returning({ code: qualityStandards.standardCode });
  if (!row) return { ok: false, error: "Quality standard not found in your organization." };
  revalidatePath(`/development-os/quality-standards/${encodeURIComponent(row.code)}`);
  revalidatePath("/development-os/quality-standards");
  return { ok: true };
});
}

/** PROD-6 (F2) — retire / restore a standard (soft; inspections keep their reference). */
export async function setQualityStandardActive(input: {
  id: string;
  isActive: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = z.object({ id: z.string().uuid(), isActive: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid input" };
  const db = requireDb();
  const [row] = await db
    .update(qualityStandards)
    .set({ isActive: parsed.data.isActive, updatedAt: new Date() })
    .where(and(eq(qualityStandards.id, parsed.data.id), eq(qualityStandards.organizationId, organizationId)))
    .returning({ code: qualityStandards.standardCode });
  if (!row) return { ok: false, error: "Quality standard not found in your organization." };
  revalidatePath(`/development-os/quality-standards/${encodeURIComponent(row.code)}`);
  revalidatePath("/development-os/quality-standards");
  return { ok: true };
});
}
