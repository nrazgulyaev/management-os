"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { syncUnitStoredStatusAction } from "@/lib/development/server/sales/unit-consistency-actions";

export function SyncStoredStatusButton({ villaIds, label }: { villaIds: string[]; label: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={pending || villaIds.length === 0}
        onClick={() =>
          startTransition(async () => {
            const r = await syncUnitStoredStatusAction({ villaIds });
            if (r.ok) {
              setMsg({ ok: true, text: `Synced ${r.synced} unit${r.synced === 1 ? "" : "s"}.` });
              router.refresh();
            } else setMsg({ ok: false, text: r.error });
          })
        }
      >
        {pending ? "Syncing…" : label}
      </Button>
      {msg ? <span className={`text-[12px] ${msg.ok ? "text-ok" : "text-danger"}`}>{msg.text}</span> : null}
    </span>
  );
}
