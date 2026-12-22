"use server";

/**
 * UI adapter for change-order lifecycle transitions. transitionChangeOrder is
 * "use server" + org-scoped + validates the state machine, but does not
 * revalidate. This wrapper adds per-slug revalidation + a uniform result shape.
 */

import { revalidatePath } from "next/cache";
import { transitionChangeOrder } from "@/lib/development/server/change-orders/change-order-actions";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";
import { requireOrgStaff } from "@/features/auth/require-staff";

type ChangeOrderStatus =
  | "requested"
  | "under_review"
  | "approved"
  | "in_progress"
  | "completed"
  | "rejected"
  | "cancelled";

export async function transitionChangeOrderAction(input: {
  changeOrderId: string;
  slug: string;
  code: string;
  to: ChangeOrderStatus;
  approvalNotes?: string;
  rejectionReason?: string;
  budgetCategoryId?: string;
  commitmentId?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return userFacing(async () => {
  await requireOrgStaff();
  try {
    await transitionChangeOrder({
      changeOrderId: input.changeOrderId,
      to: input.to,
      approvalNotes: input.approvalNotes?.trim() || null,
      rejectionReason: input.rejectionReason?.trim() || null,
      budgetCategoryId: input.budgetCategoryId || null,
      commitmentId: input.commitmentId || null,
    });
    revalidatePath(
      `/development-os/projects/${input.slug}/change-orders/${input.code}`,
    );
    revalidatePath(`/development-os/projects/${input.slug}/change-orders`);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: errorText(e, "Failed to transition change order."),
    };
  }
});
}
