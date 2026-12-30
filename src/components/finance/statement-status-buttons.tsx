"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { askConfirm } from "@/components/ui/ask";
import { setStatementStatusAction } from "@/features/finance/actions";

/** Lifecycle buttons of a statement; a refusal is shown, never swallowed. */
export function StatementStatusButtons({
  statementId,
  transitions,
}: {
  statementId: string;
  transitions: { next: string; label: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = async (next: string) => {
    if (next === "voided" && !(await askConfirm("Cancel this statement? It stops counting for the owner. A new one can be created after that.", "Cancel statement", { danger: true }))) return;
    setError(null);
    start(async () => {
      const fd = new FormData();
      fd.set("id", statementId);
      fd.set("next", next);
      const res = await setStatementStatusAction(null, fd);
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  };

  return (
    <>
      {transitions.map((t) => (
        <Button key={t.next} size="sm" variant="secondary" disabled={pending} onClick={() => run(t.next)}>
          {t.label}
        </Button>
      ))}
      {error && <span role="alert" className="text-xs text-danger">{error}</span>}
    </>
  );
}
