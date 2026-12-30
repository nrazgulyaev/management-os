"use client";

import { useSave, Problem } from "@/components/finance/finance-form";
import { dismissAttentionItemAction, restoreAttentionItemAction, snoozeAttentionItemAction } from "@/features/attention/actions";
import type { AttentionKind } from "@/features/attention/attention-pure";

const said = async (call: Promise<{ ok: boolean; error?: string }>) => {
  const r = await call;
  return r.ok ? { ok: true as const } : { ok: false as const, error: r.error ?? "That did not work. Try again." };
};

/** "Later", "leave it", or bring back one matter of the list. */
export function AttentionRowActions({ kind, entityId, hidden }: { kind: AttentionKind; entityId: string; hidden?: boolean }) {
  const { busy, error, run } = useSave();
  if (hidden) {
    return (
      <>
        <button type="button" disabled={busy} className="btn btn-sm btn-ghost" onClick={() => run(() => said(restoreAttentionItemAction({ kind, entityId })))}>
          Bring back
        </button>
        <Problem>{error}</Problem>
      </>
    );
  }
  return (
    <>
      <select
        aria-label="Remind me later"
        disabled={busy}
        value=""
        className="later-pick"
        onChange={(e) => {
          const preset = e.target.value as "1d" | "3d" | "7d" | "14d" | "";
          if (preset) run(() => said(snoozeAttentionItemAction({ kind, entityId, preset })));
        }}
      >
        <option value="">Later</option>
        <option value="1d">In a day</option>
        <option value="3d">In 3 days</option>
        <option value="7d">In a week</option>
        <option value="14d">In 2 weeks</option>
      </select>
      <button type="button" disabled={busy} className="btn btn-sm btn-ghost" onClick={() => run(() => said(dismissAttentionItemAction({ kind, entityId })))}>
        Hide
      </button>
      <Problem>{error}</Problem>
    </>
  );
}
