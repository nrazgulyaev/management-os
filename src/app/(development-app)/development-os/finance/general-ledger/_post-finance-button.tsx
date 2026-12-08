"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { BookUp } from "lucide-react";
import {
  postConstructionToGlAction,
  postFinanceToGlAction,
} from "@/lib/development/server/general-ledger/journal-actions";

/**
 * Triggers the idempotent auto-posters — revenue + expense sub-ledgers, and
 * construction money (vendor bills, bill payments, Dev-OS bank rows, in USD)
 * — and reports how many entries each created.
 */
export function PostFinanceButton() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [msg, setMsg] = React.useState<string | null>(null);

  function run() {
    setMsg(null);
    start(async () => {
      const res = await postFinanceToGlAction();
      const con = await postConstructionToGlAction();
      const errors = [res.error, con.error].filter(Boolean);
      const posted =
        res.revenuePosted + res.expensePosted + con.billsPosted + con.transactionsPosted + con.unlinkedPaidPosted;
      const parts = [
        `${res.revenuePosted} revenue`,
        `${res.expensePosted} expense`,
        `${con.billsPosted} bills`,
        `${con.transactionsPosted} bank rows`,
        ...(con.unlinkedPaidPosted ? [`${con.unlinkedPaidPosted} legacy paid → suspense`] : []),
      ];
      const skipped = con.skipped.length ? ` · ${con.skipped.length} skipped (${con.skipped.slice(0, 3).map((s) => `${s.ref}: ${s.reason}`).join("; ")})` : "";
      setMsg(
        (errors.length ? `Error: ${errors.join(" · ")} · ` : "") +
          (posted === 0
            ? `Up to date — nothing new (${res.reused + con.reused} already posted).`
            : `Posted ${parts.join(" + ")} (${res.reused + con.reused} already posted).`) +
          skipped,
      );
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button onClick={run} size="sm" disabled={pending}>
        <BookUp className="w-4 h-4" strokeWidth={1.75} />
        {pending ? "Posting…" : "Post finance + construction to GL"}
      </Button>
      {msg && (
        <span className="text-[11px] text-ink-tertiary max-w-[260px] text-right">
          {msg}
        </span>
      )}
    </div>
  );
}
