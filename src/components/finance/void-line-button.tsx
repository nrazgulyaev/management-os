"use client";

import { ActButton } from "@/components/finance/finance-form";
import { voidLedgerLineAction } from "@/features/finance/actions";

/** Takes a record written into the accounts back. It stays in the history, marked as taken back. */
export function VoidLineButton({ kind, id }: { kind: "revenue" | "fee" | "expense" | "tax" | "reserve"; id: string }) {
  return (
    <ActButton
      label="Take back"
      busyLabel="Taking back…"
      sure="Take this record back? It no longer counts anywhere. This cannot be undone."
      act={async () => {
        const res = await voidLedgerLineAction({ kind, id });
        return res.ok ? { ok: true } : { ok: false, error: res.error ?? "That did not work. Try again." };
      }}
    />
  );
}
