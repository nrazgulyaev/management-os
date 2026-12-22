"use server";

/**
 * Wire-up — "use server" adapter for the server-only BOQ status
 * state-machine action. The underlying transitionBoqStatus already
 * enforces requireInternalUser + org-scoping on the update; this wrapper
 * only adapts the call shape to {ok}|{ok,error} and revalidates the
 * affected detail path. NO authority added.
 */

import { revalidatePath } from "next/cache";
import { transitionBoqStatus } from "@/lib/development/server/boq/boq-actions";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";
import { requireOrgStaff } from "@/features/auth/require-staff";

type BoqStatus =
  | "draft"
  | "under_review"
  | "approved"
  | "tender"
  | "awarded"
  | "superseded"
  | "archived";

type ActionResult = { ok: true } | { ok: false; error: string };

export async function transitionBoqStatusAction(input: {
  boqDocumentId: string;
  boqCode: string;
  to: BoqStatus;
}): Promise<ActionResult> {
  return userFacing(async () => {
  await requireOrgStaff();
  try {
    await transitionBoqStatus({ boqDocumentId: input.boqDocumentId, to: input.to });
    revalidatePath(
      `/development-os/boq/${encodeURIComponent(input.boqCode)}`,
    );
    revalidatePath("/development-os/boq");
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: errorText(e, "Failed to transition BOQ status."),
    };
  }
});
}
