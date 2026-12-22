"use server";

/**
 * Wave D — "use server" adapters for the transaction inline-edit controls
 * (allocation split / reconcile / link-to-commitment). The underlying
 * actions are org-scoped + audited in transaction-actions.ts; these wrap
 * them with a normalized {ok,error} result + revalidatePath so the
 * co-located client drawer can call them without trusting client input.
 */

import { revalidatePath } from "next/cache";
import {
  reconcileTransaction,
  splitTransactionAllocation,
  linkTransactionToCommitmentLedger,
} from "@/lib/development/server/transaction-actions";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";
import { requireOrgStaff } from "@/features/auth/require-staff";

type Result = { ok: true } | { ok: false; error: string };

function path(id: string): string {
  return `/development-os/finance/transactions/${id}`;
}

export async function reconcileTransactionAction(
  transactionId: string,
  statementLineRef: string,
): Promise<Result> {
  return userFacing(async () => {
  await requireOrgStaff();
  try {
    await reconcileTransaction(transactionId, statementLineRef);
    revalidatePath(path(transactionId));
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: errorText(e, "Reconcile failed."),
    };
  }
});
}

export async function splitAllocationAction(
  transactionId: string,
  allocationMap: Record<string, number>,
): Promise<Result> {
  return userFacing(async () => {
  await requireOrgStaff();
  try {
    await splitTransactionAllocation({ transactionId, allocationMap });
    revalidatePath(path(transactionId));
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: errorText(e, "Allocation split failed."),
    };
  }
});
}

export async function linkCommitmentAction(
  transactionId: string,
  commitmentLedgerId: string,
): Promise<Result> {
  return userFacing(async () => {
  await requireOrgStaff();
  try {
    await linkTransactionToCommitmentLedger(transactionId, commitmentLedgerId);
    revalidatePath(path(transactionId));
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: errorText(e, "Link to commitment failed."),
    };
  }
});
}
