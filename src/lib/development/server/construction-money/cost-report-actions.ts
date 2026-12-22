"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { devCostForecastOverrides } from "@/lib/db/schema/construction-money";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { assertRefsInOrg } from "@/lib/development/server/org-ownership";
import { MoneyInputError, parseMajorToMinor } from "@/lib/development/construction-money/cost-control-pure";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

const schema = z.object({
  projectId: z.string().uuid(),
  categoryId: z.string().uuid(),
  /** USD decimal string; empty / omitted clears the override. */
  amount: z.string().max(40).optional(),
  note: z.string().max(500).optional(),
  slug: z.string().max(200).optional(),
});

/** Set / clear the manual cost-to-complete for one category of a project (USD). */
export async function setCostToCompleteOverride(
  input: z.input<typeof schema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return userFacing(async () => {
  try {
    const me = await requireInternalUser();
    const organizationId = await requireOrgId();
    const p = schema.parse(input);
    const db = requireDb();
    await assertRefsInOrg(db, organizationId, { projectId: p.projectId, categoryId: p.categoryId });
    const clear = !p.amount || p.amount.trim() === "";
    if (clear) {
      await db
        .delete(devCostForecastOverrides)
        .where(
          and(
            eq(devCostForecastOverrides.organizationId, organizationId),
            eq(devCostForecastOverrides.projectId, p.projectId),
            eq(devCostForecastOverrides.categoryId, p.categoryId),
          ),
        );
    } else {
      const note = (p.note ?? "").trim();
      if (note.length < 3) return { ok: false, error: "Add a short note explaining the manual estimate." };
      const amount = parseMajorToMinor(p.amount!, "USD");
      await db
        .insert(devCostForecastOverrides)
        .values({
          organizationId,
          projectId: p.projectId,
          categoryId: p.categoryId,
          costToCompleteUsdMinor: amount,
          note,
          setBy: me.appUser?.id ?? null,
        })
        .onConflictDoUpdate({
          target: [devCostForecastOverrides.projectId, devCostForecastOverrides.categoryId],
          set: { costToCompleteUsdMinor: amount, note, setBy: me.appUser?.id ?? null, updatedAt: new Date() },
          setWhere: eq(devCostForecastOverrides.organizationId, organizationId),
        });
    }
    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action: clear ? "cost_forecast.override_cleared" : "cost_forecast.override_set",
      entityType: "project",
      entityId: p.projectId,
      metadata: { categoryId: p.categoryId, amount: p.amount ?? null, note: p.note ?? null },
    });
    if (p.slug) revalidatePath(`/development-os/projects/${p.slug}/cost-report`);
    return { ok: true };
  } catch (e) {
    if (e instanceof MoneyInputError) return { ok: false, error: e.message };
    return { ok: false, error: errorText(e, "Could not save the estimate.") };
  }
});
}
