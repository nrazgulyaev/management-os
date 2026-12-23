"use client";

/** The quiet line that moves the whole company to the manager's desk and back. */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setWorkToolAction } from "@/features/workspace/tool-actions";

export function DeskSwitch({ on }: { on: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const flip = () =>
    start(async () => {
      const r = await setWorkToolAction({ tool: "managerDesk", on: !on }).catch(() => ({ ok: false, error: undefined }));
      setError(r.ok ? null : (r.error ?? "That did not work. Try again."));
      router.refresh();
    });
  return (
    <p className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-tertiary">
      {!on && <span>Arrivals, cleaning, messages and unpaid bookings on one screen, for your whole team.</span>}
      <button type="button" onClick={flip} disabled={pending} className="min-h-[44px] text-accent underline disabled:opacity-50">
        {on ? "Use the previous overview" : "Try the manager's desk"}
      </button>
      {error && (
        <span role="alert" className="text-danger">
          {error}
        </span>
      )}
    </p>
  );
}
