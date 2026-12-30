"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { askConfirm } from "@/components/ui/ask";
import { Button } from "@/components/ui/button";
import { revokeApiKey } from "@/lib/development/server/api/api-key-actions";
import { revokeClaudeConnection } from "@/lib/mcp/connection-actions";

/** Closes a key or a Claude connection for good, after a question. */
export function CloseKeyButton({ kind, id, name }: { kind: "key" | "connection"; id: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function close() {
    const question = kind === "key" ? `Close the key ${name}? Whoever uses it loses access at once, and the key cannot be opened again.` : `Disconnect ${name}? Claude will ask to sign in again next time.`;
    if (!(await askConfirm(question, kind === "key" ? "Close key" : "Disconnect", { danger: true }))) return;
    startTransition(async () => {
      const r = kind === "key" ? await revokeApiKey({ keyId: id, reason: "Closed in settings" }) : await revokeClaudeConnection(id);
      if (r.ok) router.refresh();
      else setError(("error" in r && r.error) || "It did not close. Try again.");
    });
  }

  return (
    <div className="quiet-acts">
      <Button type="button" variant="ghost" disabled={pending} onClick={close}>
        {pending ? "Closing…" : kind === "key" ? "Close key" : "Disconnect"}
      </Button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
