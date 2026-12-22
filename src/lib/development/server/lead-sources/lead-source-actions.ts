"use server";
import "server-only";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { marketingLeadSources } from "@/lib/db/schema/marketing";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { editableByOrg } from "@/lib/development/server/reference-scope";
import { userFacing } from "@/lib/errors/user-error-pure";

// DATA-1: these server actions had no auth and wrote rows shared by every
// org. Now: staff only; new sources belong to the caller's org; platform
// seed sources (org NULL) can only be changed by a super admin.
async function leadSourceWriteScope(sourceKey: string) {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  return and(
    eq(marketingLeadSources.sourceKey, sourceKey),
    editableByOrg(marketingLeadSources.organizationId, organizationId, ctx.isSuperAdmin),
  );
}

const createSchema = z.object({
  sourceKey: z
    .string()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9_]+$/, "snake_case only"),
  displayName: z.string().min(2).max(100),
  channelType: z.string(),
  platform: z.string().optional(),
  isPaid: z.boolean().default(false),
  defaultAttributionModel: z
    .enum(["first_touch", "last_touch", "linear", "time_decay", "position_based"])
    .optional(),
});

export async function createLeadSource(input: z.input<typeof createSchema>) {
  return userFacing(async () => {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message };
  }
  const db = getDb();
  if (!db) return { ok: false as const, error: "DB not configured" };
  await requireInternalUser();
  const organizationId = await requireOrgId();
  await db.insert(marketingLeadSources).values({
    organizationId,
    sourceKey: parsed.data.sourceKey,
    displayName: parsed.data.displayName,
    channelType: parsed.data.channelType,
    platform: parsed.data.platform ?? null,
    isPaid: parsed.data.isPaid,
    defaultAttributionModel: parsed.data.defaultAttributionModel ?? null,
  });
  return { ok: true as const };
});
}

export async function deactivateLeadSource(sourceKey: string) {
  return userFacing(async () => {
  const db = getDb();
  if (!db) return { ok: false as const, error: "DB not configured" };
  const updated = await db
    .update(marketingLeadSources)
    .set({ isActive: false })
    .where(await leadSourceWriteScope(sourceKey))
    .returning({ id: marketingLeadSources.id });
  if (updated.length === 0) return { ok: false as const, error: "Lead source not found or not editable" };
  return { ok: true as const };
});
}

/**
 * Stage 10.E.6 — edit a lead source's display fields. The
 * `sourceKey` is immutable post-create (it's referenced by historical
 * lead rows). Other fields (displayName, channelType, platform,
 * isPaid, defaultAttributionModel) are operationally correctable.
 */
const updateSchema = createSchema.omit({ sourceKey: true });

export async function updateLeadSource(
  sourceKey: string,
  input: z.input<typeof updateSchema>,
) {
  return userFacing(async () => {
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message };
  }
  const db = getDb();
  if (!db) return { ok: false as const, error: "DB not configured" };
  const updated = await db
    .update(marketingLeadSources)
    .set({
      displayName: parsed.data.displayName,
      channelType: parsed.data.channelType,
      platform: parsed.data.platform ?? null,
      isPaid: parsed.data.isPaid,
      defaultAttributionModel: parsed.data.defaultAttributionModel ?? null,
    })
    .where(await leadSourceWriteScope(sourceKey))
    .returning({ id: marketingLeadSources.id });
  if (updated.length === 0) return { ok: false as const, error: "Lead source not found or not editable" };
  return { ok: true as const };
});
}
