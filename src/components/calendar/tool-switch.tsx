"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { setWorkToolAction } from "@/features/workspace/tool-actions";

/** Switches a new screen on or off for the whole company. */
export function ToolSwitch({ tool, on, label }: { tool: "liveCalendar" | "managerDesk" | "automations" | "guestInbox" | "ownerWeekly"; on: boolean; label: string }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  return (
    <>
      <button
        type="button"
        className={`btn btn-sm ${on ? "btn-secondary" : "btn-ghost"}`}
        title="Changes the screen for everyone in your company"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const res = await setWorkToolAction({ tool, on }).catch(() => ({ ok: false, error: "That did not work. Try again." }));
            if (res.ok) router.refresh();
            else setError(res.error ?? "That did not work. Try again.");
          })
        }
      >
        {label}
      </button>
      {error && (
        <span role="alert" className="text-danger">
          {error}
        </span>
      )}
    </>
  );
}
