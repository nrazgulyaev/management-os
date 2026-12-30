"use client";

/**
 * Stage 7.F.B.2 — Google Workspace connection client wrapper.
 *
 * Renders the Connect / Reconnect / Disconnect buttons. The
 * connect/reconnect flow is a simple <a href> to the OAuth start
 * route — no server action needed since it's a redirect chain.
 */

import { askConfirm } from "@/components/ui/ask";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { disconnectGoogleConnectionAction } from "@/lib/google-workspace/connection-actions";

interface Props {
  connectionId: string | null;
  organizationId: string | null;
}

export function GoogleWorkspaceActions({
  connectionId,
  organizationId,
}: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const onDisconnect = async () => {
    if (!connectionId || !organizationId) return;
    if (
      !(await askConfirm("Disconnect Google Workspace? New data stops coming in. What is already here stays.", "Disconnect", { danger: true }))
    ) {
      return;
    }
    startTransition(async () => {
      setError(null);
      try {
        // TENANCY: only the connectionId is sent — the action derives the
        // org from the session, so the client-supplied org is never trusted.
        const res = await disconnectGoogleConnectionAction({ connectionId });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  };

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <a
        href="/api/oauth/google-workspace/start"
        className="inline-block text-sm px-4 py-2 rounded bg-accent text-white hover:bg-accent-deep"
      >
        {connectionId ? "Reconnect Google" : "Connect Google Workspace"}
      </a>
      {connectionId && (
        <button
          type="button"
          onClick={onDisconnect}
          disabled={pending}
          className="text-sm px-3 py-2 rounded border border-danger/30 text-danger hover:bg-danger-weak disabled:opacity-50"
        >
          {pending ? "…" : "Disconnect"}
        </button>
      )}
      {error && <span className="text-xs text-danger ml-2">{error}</span>}
    </div>
  );
}
