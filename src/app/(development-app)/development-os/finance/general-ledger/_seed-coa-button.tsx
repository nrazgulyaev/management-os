"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { seedChartOfAccountsAction } from "@/lib/development/server/general-ledger/journal-actions";

/** One-click standard chart of accounts for an org that has none yet. */
export function SeedCoaButton() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [msg, setMsg] = React.useState<string | null>(null);
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        size="sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await seedChartOfAccountsAction();
            setMsg(res.ok ? `Added ${res.inserted} accounts.` : `Error: ${res.error}`);
            router.refresh();
          })
        }
      >
        {pending ? "Seeding…" : "Seed standard chart of accounts"}
      </Button>
      {msg && <span className="text-[11px] text-ink-tertiary">{msg}</span>}
    </div>
  );
}
