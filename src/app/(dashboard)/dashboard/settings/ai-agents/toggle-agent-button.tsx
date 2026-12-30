"use client";

import { useState, useTransition } from "react";
import { setAgentEnabledAction } from "@/features/ai-agents/agent-config-actions";
import type { ConfigurableAgentKey } from "@/features/ai-agents/agent-config-keys";

/** Switches one assistant on or off for the whole company, at once. */
export function ToggleAgentButton({ agentKey, name, currentEnabled }: { agentKey: ConfigurableAgentKey; name: string; currentEnabled: boolean }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleToggle(): void {
    setError(null);
    startTransition(async () => {
      const r = await setAgentEnabledAction({ agentKey, enabled: !currentEnabled });
      if (!r.ok) setError(r.error);
    });
  }

  return (
    <span className="flip">
      <button type="button" role="switch" aria-checked={currentEnabled} aria-label={name} disabled={pending} onClick={handleToggle}>
        <i aria-hidden />
        <span aria-hidden>{pending ? "Saving…" : currentEnabled ? "On" : "Off"}</span>
      </button>
      {error && <em role="alert">{error}</em>}
    </span>
  );
}
