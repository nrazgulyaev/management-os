"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { postSupportReplyAction } from "../actions";

export function ReplyForm({ threadId }: { threadId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState("");

  function submit() {
    setError(null);
    startTransition(async () => {
      const result = await postSupportReplyAction({ threadId, body: body.trim() });
      if (!result.ok) return setError(result.error);
      setBody("");
      router.refresh();
    });
  }

  return (
    <form action={submit} className="sheet-form talk-reply">
      <label>
        <span className="sr-only">Your reply</span>
        <textarea required maxLength={8000} rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a reply" />
      </label>
      {error && (
        <p className="sheet-problem" role="alert">
          {error}
        </p>
      )}
      <div className="sheet-foot">
        <Button type="submit" disabled={pending || !body.trim()}>
          {pending ? "Sending…" : "Send"}
        </Button>
      </div>
    </form>
  );
}
