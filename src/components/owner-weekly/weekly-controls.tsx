"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { retryOwnerWeeklyAction, setOwnerWeeklyAction } from "@/features/owner-weekly/actions";

function ActionButton({ label, run }: { label: string; run: () => Promise<{ ok: boolean; error?: string }> }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        className="btn btn-secondary btn-sm min-h-11"
        disabled={busy}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await run().catch(() => ({ ok: false, error: "That did not work. Try again." }));
            if (!res.ok) setError(res.error ?? "That did not work. Try again.");
            router.refresh();
          })
        }
      >
        {busy ? "Working…" : label}
      </button>
      {error && (
        <span role="alert" className="text-[12px] text-danger">
          {error}
        </span>
      )}
    </span>
  );
}

export function WeeklyOwnerSwitch({ ownerId, on }: { ownerId: string; on: boolean }) {
  return <ActionButton label={on ? "Turn off" : "Turn on"} run={() => setOwnerWeeklyAction({ ownerId, on: !on })} />;
}

export function WeeklyRetry({ summaryId, channel }: { summaryId: string; channel: "email" | "whatsapp" }) {
  return <ActionButton label={channel === "email" ? "Send email again" : "Send WhatsApp again"} run={() => retryOwnerWeeklyAction({ summaryId, channel })} />;
}
