"use client";

/**
 * "Cancel PO" action for the material PO detail page.
 *
 * Prompts for a cancellation reason (min 3 chars) and routes through
 * the org-scoped, audited `cancelMaterialPO` server action. The caller
 * is responsible for hiding this button once the PO is fully delivered
 * (or already cancelled) — it is only rendered for in-flight POs.
 */

import { askText } from "@/components/ui/ask";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban } from "lucide-react";
import { cancelMaterialPO } from "@/lib/development/server/material-actions";
import { errorText } from "@/lib/errors/user-error-pure";

export function CancelPoButton({ poId }: { poId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function handleCancel() {
    const reason = await askText("Cancel this purchase order?", { label: "Reason", type: "note", min: 3, confirmLabel: "Cancel order", danger: true });
    if (reason === null) return;
    setError(null);
    startTransition(async () => {
      try {
        await cancelMaterialPO(poId, reason);
        router.refresh();
      } catch (e) {
        setError(errorText(e, "Failed to cancel PO"));
      }
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={handleCancel}
        disabled={pending}
        className="btn btn-secondary justify-center w-full text-danger"
      >
        <Ban className="w-4 h-4" strokeWidth={1.75} />
        {pending ? "Cancelling…" : "Cancel PO"}
      </button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
