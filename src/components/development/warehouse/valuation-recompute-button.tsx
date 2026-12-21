"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { recomputeInventoryValuationAction } from "@/lib/development/server/inventory/valuation-actions";

export function ValuationRecomputeButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-3">
      <Button
        variant="secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await recomputeInventoryValuationAction();
            setMsg(r.ok ? `Rebuilt ${r.rows} ledger rows for ${r.items} items.` : (r.error ?? "Failed"));
            router.refresh();
          })
        }
      >
        {pending ? "Rebuilding…" : "Rebuild valuation from movements"}
      </Button>
      {msg ? <span className="text-[12px] text-ink-3">{msg}</span> : null}
    </div>
  );
}
