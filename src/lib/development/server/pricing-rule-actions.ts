"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { projects } from "@/lib/db/schema/projects";
import { pricingRules } from "@/lib/db/schema/sales";
import {
  getCurrentUserContext,
  hasPermission,
  AuthorizationError,
} from "@/features/auth/permissions";
import { assertWritableContext } from "@/features/impersonation/resolve-pure";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { validatePricingRule } from "@/lib/development/pricing-rule-input";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

/**
 * Project pricing rule — the write side.
 *
 * Reservations lock the unit price computed from `pricing_rules`, but the
 * table had no writer anywhere in the UI, so a new project could never take
 * a reservation ("No pricing rule for this project"). This action creates or
 * updates the one rule a project has (project_id is unique).
 *
 * Gate: internal staff who run projects or finance for the org. The project
 * must belong to the caller's org.
 */

const WRITE_PERMISSIONS = ["projects.write", "finance.write"];

async function requirePricingRuleWriter() {
  const ctx = await getCurrentUserContext();
  if (ctx.mode === "demo") throw new AuthorizationError("Demo mode is read-only");
  if (!ctx.isInternal) throw new AuthorizationError("Internal access required");
  if (ctx.impersonation) assertWritableContext(ctx);
  if (!WRITE_PERMISSIONS.some((p) => hasPermission(ctx, p))) {
    throw new AuthorizationError("Missing permission to set project pricing");
  }
  return ctx;
}

const inputSchema = z.object({
  projectId: z.string().uuid(),
  ruleType: z.string(),
  basePriceUsd: z.union([z.number(), z.string()]),
  escalationPercent: z.union([z.number(), z.string()]).optional().nullable(),
  escalationFrequency: z.string().optional().nullable(),
  escalationStartTrigger: z.string().optional().nullable(),
  escalationStartValue: z.string().optional().nullable(),
  ceilingPriceUsd: z.union([z.number(), z.string()]).optional().nullable(),
  notes: z.string().optional().nullable(),
});

export type SavePricingRuleResult = { ok: true } | { ok: false; error: string };

export async function savePricingRuleAction(
  input: z.input<typeof inputSchema>,
): Promise<SavePricingRuleResult> {
  return userFacing(async () => {
  let ctx;
  try {
    ctx = await requirePricingRuleWriter();
  } catch (e) {
    return { ok: false, error: errorText(e, "Not allowed.") };
  }
  const organizationId = await requireOrgId();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid input." };

  const check = validatePricingRule(parsed.data);
  if (!check.ok) return { ok: false, error: check.error };
  const v = check.value;

  const db = requireDb();
  const [project] = await db
    .select({ id: projects.id, slug: projects.slug })
    .from(projects)
    .where(and(eq(projects.id, parsed.data.projectId), eq(projects.organizationId, organizationId)))
    .limit(1);
  if (!project) return { ok: false, error: "Project not found." };

  const actorUserId = ctx.appUser?.id ?? null;
  const values = {
    ruleType: v.ruleType,
    basePriceUsdMinor: v.basePriceUsdMinor,
    escalationPercent: String(v.escalationPercent),
    escalationFrequency: v.escalationFrequency,
    escalationStartTrigger: v.escalationStartTrigger,
    escalationStartValue: v.escalationStartValue,
    ceilingPriceUsdMinor: v.ceilingPriceUsdMinor,
    isActive: true,
    notes: v.notes,
  };

  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        id: pricingRules.id,
        ruleType: pricingRules.ruleType,
        basePriceUsdMinor: pricingRules.basePriceUsdMinor,
        escalationPercent: pricingRules.escalationPercent,
        ceilingPriceUsdMinor: pricingRules.ceilingPriceUsdMinor,
      })
      .from(pricingRules)
      .where(eq(pricingRules.projectId, project.id))
      .limit(1);

    const [row] = await tx
      .insert(pricingRules)
      .values({ projectId: project.id, createdBy: actorUserId, ...values })
      .onConflictDoUpdate({
        target: pricingRules.projectId,
        set: { ...values, updatedAt: new Date() },
      })
      .returning({ id: pricingRules.id });

    await recordAuditEvent(
      {
        action: before ? "pricing_rule.update" : "pricing_rule.create",
        entityType: "pricing_rule",
        organizationId,
        entityId: row.id,
        actorUserId,
        before: before
          ? {
              ruleType: before.ruleType,
              basePriceUsdMinor: before.basePriceUsdMinor.toString(),
              escalationPercent: before.escalationPercent,
              ceilingPriceUsdMinor: before.ceilingPriceUsdMinor?.toString() ?? null,
            }
          : undefined,
        after: {
          projectId: project.id,
          ruleType: v.ruleType,
          basePriceUsdMinor: v.basePriceUsdMinor.toString(),
          escalationPercent: v.escalationPercent,
          escalationFrequency: v.escalationFrequency,
          escalationStartTrigger: v.escalationStartTrigger,
          escalationStartValue: v.escalationStartValue,
          ceilingPriceUsdMinor: v.ceilingPriceUsdMinor?.toString() ?? null,
        },
      },
      { tx },
    );
  });

  revalidatePath(`/development-os/projects/${project.slug}`);
  revalidatePath("/development-os/reservations");
  return { ok: true };
});
}
