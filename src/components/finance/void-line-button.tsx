"use client";

/**
 * Row-level "Void" control for the finance ledgers. Posted revenue/fee/expense/
 * tax lines and reserve movements flow into owner statements, so a wrong posting
 * must be reversible — this calls the org-scoped voidLedgerLineAction
 * (posted → voided) and refreshes.
 */

import { askConfirm } from "@/components/ui/ask";
import * as React from "react";
import { useRouter } from "next/navigation";
import { voidLedgerLineAction } from "@/features/finance/actions";

export function VoidLineButton({
  kind,
  id,
}: {
  kind: "revenue" | "fee" | "expense" | "tax" | "reserve";
  id: string;
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [err, setErr] = React.useState<string | null>(null);

  async function onVoid() {
    if (
      !(await askConfirm("Void this posted line? It will be left out of owner statements. This can't be undone.", "Void line", { danger: true }))
    )
      return;
    setErr(null);
    start(async () => {
      const r = await voidLedgerLineAction({ kind, id });
      if (!r.ok) {
        setErr(r.error ?? "Could not void this line.");
        return;
      }
      router.refresh();
    });
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={onVoid}
        disabled={pending}
        className="text-xs text-danger hover:underline disabled:opacity-50"
      >
        {pending ? "Voiding…" : "Void"}
      </button>
      {err && <span className="text-[11px] text-danger">{err}</span>}
    </span>
  );
}
