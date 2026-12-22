"use server";

import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { assertRefsInOrg } from "@/lib/development/server/org-ownership";
import { applyChangeOrderInTx } from "./change-order-budget";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

const schema = z.object({
  changeOrderId: z.string().uuid(),
  categoryId: z.string().uuid(),
  commitmentId: z.string().uuid().nullable().optional(),
});

export type ApplyCoActionResult =
  | { ok: true; status: string; budgetUsdMinor: string; commitmentDeltaMinor: string | null }
  | { ok: false; error: string };

/**
 * Apply an APPROVED change order to the revised budget (and, optionally, to a
 * commitment) when that was not done at approval time. Idempotent: a second
 * call reports "already_applied" and changes nothing.
 */
export async function applyChangeOrderToBudget(
  input: z.input<typeof schema>,
): Promise<ApplyCoActionResult> {
  return userFacing(async () => {
  try {
    const me = await requireInternalUser();
    const organizationId = await requireOrgId();
    const parsed = schema.parse(input);
    const db = requireDb();
    await assertRefsInOrg(db, organizationId, {
      categoryId: parsed.categoryId,
      commitmentLedgerId: parsed.commitmentId ?? null,
    });
    const r = await db.transaction((tx) =>
      applyChangeOrderInTx(tx, organizationId, me.appUser?.id ?? null, {
        changeOrderId: parsed.changeOrderId,
        categoryId: parsed.categoryId,
        commitmentId: parsed.commitmentId ?? null,
        requireCategory: true,
      }),
    );
    if (r.status === "applied") {
      await recordAuditEvent({
        organizationId,
        actorUserId: me.appUser?.id ?? null,
        action: "change_order.budget_applied",
        entityType: "change_order",
        entityId: parsed.changeOrderId,
        metadata: { budgetUsdMinor: r.budgetUsdMinor.toString(), commitmentDeltaMinor: r.commitmentDeltaMinor?.toString() ?? null },
      });
    }
    return { ok: true, status: r.status, budgetUsdMinor: r.budgetUsdMinor.toString(), commitmentDeltaMinor: r.commitmentDeltaMinor?.toString() ?? null };
  } catch (e) {
    return { ok: false, error: errorText(e, "Could not apply the change order.") };
  }
});
}
