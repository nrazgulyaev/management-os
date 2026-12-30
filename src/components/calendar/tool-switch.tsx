"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { WorkTools } from "@/features/workspace/tools";
import { setWorkToolAction } from "@/features/workspace/tool-actions";

/** Switches a new screen on or off for the whole company. */
export function ToolSwitch({ tool, on, label, main }: { tool: keyof WorkTools; on: boolean; label: string; main?: boolean }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  return (
    <>
      <button
        type="button"
        className={main ? "btn btn-primary" : `btn btn-sm ${on ? "btn-secondary" : "btn-ghost"}`}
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
