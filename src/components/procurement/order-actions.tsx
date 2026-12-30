"use client";

import { useTransition, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  approvePurchaseOrderAction,
  cancelPurchaseOrderAction,
  confirmPurchaseOrderAction,
  markPurchaseOrderReceivedAction,
  sendPurchaseOrderAction,
} from "@/features/procurement/actions";

const TERMINAL = ["received", "cancelled"];

export function OrderActions({
  id,
  status,
  canApprove,
  canWrite,
  needsYes,
  total,
}: {
  id: string;
  status: string;
  canApprove: boolean;
  canWrite: boolean;
  /** Above the limit, or more than was approved. */
  needsYes: boolean;
  /** The sum on the screen: only this sum is approved. */
  total: string;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = (action: typeof sendPurchaseOrderAction) => {
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("id", id);
      fd.set("total", total);
      const res = await action(null, fd);
      if (!res.ok) setError(res.error);
    });
  };

  const isTerminal = TERMINAL.includes(status);

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {status === "draft" && needsYes && canApprove && (
        <Button size="sm" disabled={pending} onClick={() => run(approvePurchaseOrderAction)}>
          Approve the sum
        </Button>
      )}
      {status === "draft" && !needsYes && canWrite && (
        <Button size="sm" disabled={pending} onClick={() => run(sendPurchaseOrderAction)}>
          Mark as sent
        </Button>
      )}
      {status === "sent" && canWrite && (
        <Button size="sm" disabled={pending} onClick={() => run(confirmPurchaseOrderAction)}>
          Supplier agreed
        </Button>
      )}
      {!isTerminal && status !== "draft" && canWrite && (
        <Button size="sm" variant={status === "confirmed" || status === "partially_received" ? undefined : "ghost"} disabled={pending} onClick={() => run(markPurchaseOrderReceivedAction)}>
          All arrived
        </Button>
      )}
      {!isTerminal && canWrite && (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(cancelPurchaseOrderAction)}>
          Cancel order
        </Button>
      )}
      {error && <span className="text-xs text-danger ml-2">{error}</span>}
    </div>
  );
}
