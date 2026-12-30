"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { setAgentCustomPromptAction } from "@/features/ai-agents/agent-config-actions";
import type { ConfigurableAgentKey } from "@/features/ai-agents/agent-config-keys";

/** The usual instruction, and the company's own one instead of it. */
export function CustomPromptForm({ agentKey, currentOverride, canonicalPrompt }: { agentKey: ConfigurableAgentKey; currentOverride: string | null; canonicalPrompt: string }) {
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState(currentOverride ?? "");
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  function save(value: string) {
    startTransition(async () => {
      const r = value ? await setAgentCustomPromptAction({ agentKey, customPrompt: value }) : await setAgentCustomPromptAction({ agentKey, customPrompt: null });
      setSaid(!r.ok ? { ok: false, text: r.error } : { ok: true, text: value ? "Saved. It is asked this way from now on." : "Back to the usual instruction." });
    });
  }

  return (
    <>
      <blockquote className="set-quote">
        <small>The usual instruction</small>
        {canonicalPrompt}
      </blockquote>
      <label className="set-field">
        <span className="text-label">Yours instead of it</span>
        <textarea rows={5} maxLength={2000} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Leave empty to keep the usual one" />
      </label>
      {said && (
        <p className={said.ok ? "sheet-note" : "sheet-problem"} role={said.ok ? "status" : "alert"}>
          {said.text}
        </p>
      )}
      <div className="sheet-foot">
        {currentOverride !== null && (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              setDraft("");
              save("");
            }}
          >
            Return to the usual one
          </Button>
        )}
        <Button type="button" disabled={pending || draft.trim() === (currentOverride ?? "")} onClick={() => save(draft.trim())}>
          {pending ? "Saving…" : "Save instruction"}
        </Button>
      </div>
    </>
  );
}
