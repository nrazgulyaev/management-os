"use client";

/** Asks an assistant and shows the answer word by word. The answer is saved before it is shown. */

import * as React from "react";
import { runMgmtAgentAction, type MgmtAgentRunResult } from "./mgmt-agent-run-action";

export type Reply = { ok: true; text: string } | { ok: false };

export function useAgentStream({ agentCode, mode = "test", tickMs = 24 }: { agentCode: string; mode?: "test" | "chat"; tickMs?: number }) {
  const [streaming, setStreaming] = React.useState(false);
  const [latestDelta, setLatestDelta] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const send = React.useCallback(
    async (prompt: string): Promise<Reply> => {
      setStreaming(true);
      setError(null);
      setLatestDelta("");
      const res = await runMgmtAgentAction({ agentCode, prompt, mode }).catch((): MgmtAgentRunResult => ({ ok: false, error: "The assistant could not answer. Try again a little later." }));
      if (!res.ok) {
        setError(res.error);
        setStreaming(false);
        return { ok: false };
      }
      let shown = "";
      for (const word of res.reply.split(/(\s+)/)) {
        await new Promise((r) => setTimeout(r, tickMs));
        shown += word;
        setLatestDelta(shown);
      }
      setStreaming(false);
      return { ok: true, text: res.reply };
    },
    [agentCode, mode, tickMs],
  );

  return { streaming, latestDelta, error, send };
}
