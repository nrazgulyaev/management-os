"use server";

import { revalidatePath } from "next/cache";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { recordAuditEvent } from "@/features/audit/services";
import { recomputeOrgValuation } from "./valuation";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

/**
 * Rebuilds the valuation ledger for the caller's org by replaying every stock movement.
 * Idempotent; touches ONLY dev_os_inventory_valuation_ledger. Org + actor come from the session.
 */
export async function recomputeInventoryValuationAction(): Promise<{
  ok: boolean;
  items?: number;
  rows?: number;
  error?: string;
}> {
  return userFacing(async () => {
  try {
    const user = await requireInternalUser();
    const organizationId = await requireOrgId();
    const res = await recomputeOrgValuation(organizationId);
    await recordAuditEvent({
      organizationId,
      actorUserId: user.appUser?.id ?? null,
      action: "inventory.valuation_recompute",
      entityType: "dev_os_inventory_valuation",
      entityId: organizationId,
      metadata: { items: res.items, rows: res.rows },
    });
    revalidatePath("/development-os/inventory/valuation");
    return { ok: true, items: res.items, rows: res.rows };
  } catch (err) {
    return { ok: false, error: errorText(err, "Recompute failed") };
  }
});
}
