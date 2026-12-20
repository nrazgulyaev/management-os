"use client";

import { useState, useTransition } from "react";
import {
  dismissAttentionItemAction,
  restoreAttentionItemAction,
  snoozeAttentionItemAction,
} from "@/features/attention/actions";
import type { AttentionKind } from "@/features/attention/attention-pure";

/** Snooze / dismiss / restore buttons for one inbox row. */
export function AttentionRowActions({
  kind,
  entityId,
  hidden,
}: {
  kind: AttentionKind;
  entityId: string;
  hidden?: boolean;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : (r.error ?? "Failed"));
    });

  if (hidden) {
    return (
      <button
        type="button"
        disabled={pending}
        className="text-xs text-ink-2 underline disabled:opacity-50"
        onClick={() => run(() => restoreAttentionItemAction({ kind, entityId }))}
      >
        Restore
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 text-xs">
      <select
        aria-label="Snooze"
        disabled={pending}
        defaultValue=""
        className="rounded border border-line-soft bg-transparent px-1 py-0.5 text-xs"
        onChange={(e) => {
          const preset = e.target.value as "1d" | "3d" | "7d" | "14d" | "";
          e.target.value = "";
          if (preset) run(() => snoozeAttentionItemAction({ kind, entityId, preset }));
        }}
      >
        <option value="">Snooze…</option>
        <option value="1d">1 day</option>
        <option value="3d">3 days</option>
        <option value="7d">1 week</option>
        <option value="14d">2 weeks</option>
      </select>
      <button
        type="button"
        disabled={pending}
        className="text-ink-2 underline disabled:opacity-50"
        onClick={() => run(() => dismissAttentionItemAction({ kind, entityId }))}
      >
        Dismiss
      </button>
      {error && <span className="text-danger">{error}</span>}
    </span>
  );
}
