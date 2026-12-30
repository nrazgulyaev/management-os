"use client";

import { askConfirm, askText } from "@/components/ui/ask";
import { useRouter } from "next/navigation";
/**
 * Stage 7.F.A.3 — Dev OS purchase-request approve / reject actions.
 *
 * Wraps `transitionPurchaseRequest` (server action) with Approve / Reject /
 * Cancel buttons. Threshold check happens server-side; UI only gates
 * visibility based on the current status. Reject requires a reason.
 */

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { transitionPurchaseRequest } from "@/lib/development/server/procurement/procurement-actions";
import { errorText } from "@/lib/errors/user-error-pure";

export function DevOsPurchaseRequestActions({
  requestId,
  status,
  canApprove,
}: {
  requestId: string;
  status: string;
  canApprove: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const transition = (
    newStatus:
      | "submitted"
      | "approved"
      | "quotations_in_progress"
      | "rejected"
      | "cancelled",
    rejectionReason?: string,
  ) => {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      try {
        await transitionPurchaseRequest({
          requestId,
          newStatus,
          rejectionReason,
        });
        router.refresh();
        setSuccess(`Marked ${newStatus}`);
      } catch (err) {
        setError(errorText(err));
      }
    });
  };

  const handleReject = async () => {
    const reason = await askText("Reject this purchase request?", { label: "Reason for rejection", type: "note", min: 3, confirmLabel: "Reject", danger: true });
    if (reason === null) return;
    transition("rejected", reason);
  };

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {status === "draft" && (
        <Button
          size="sm"
          disabled={pending}
          onClick={() => transition("submitted")}
        >
          Submit for approval
        </Button>
      )}
      {status === "submitted" && canApprove && (
        <>
          <Button
            size="sm"
            disabled={pending}
            onClick={async () => {
              if (
                (await askConfirm("Approve this purchase request? The amount is checked against the approval limits again.", "Approve"))
              ) {
                transition("approved");
              }
            }}
          >
            Approve
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={handleReject}
          >
            Reject
          </Button>
        </>
      )}
      {status === "approved" && (
        <Button
          size="sm"
          disabled={pending}
          onClick={() => transition("quotations_in_progress")}
        >
          Open for quotations
        </Button>
      )}
      {!["po_created", "cancelled", "rejected"].includes(status) && (
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={async () => {
            if ((await askConfirm("Cancel this purchase request?", "Cancel request", { danger: true }))) {
              transition("cancelled");
            }
          }}
        >
          Cancel
        </Button>
      )}
      {error && <span className="text-xs text-danger ml-2">{error}</span>}
      {success && (
        <span className="text-xs text-ok ml-2">{success}</span>
      )}
    </div>
  );
}
