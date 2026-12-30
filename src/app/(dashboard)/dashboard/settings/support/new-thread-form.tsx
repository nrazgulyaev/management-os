"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Field } from "@/components/admin/form-shell";
import { Button } from "@/components/ui/button";
import { createSupportThreadAction } from "./actions";
import { PRIORITY_WORDS } from "./words";

export function NewThreadForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Kept in state, so an error does not empty what was typed.
  const [v, setV] = useState({ subject: "", priority: "normal", message: "" });

  function submit() {
    setError(null);
    startTransition(async () => {
      const result = await createSupportThreadAction({ subject: v.subject.trim(), priority: v.priority as "normal" | "high" | "urgent", message: v.message.trim() });
      if (result.ok) router.push(`/dashboard/settings/support/${result.threadId}`);
      else setError(result.error);
    });
  }

  return (
    <form action={submit} className="sheet-form">
      <Field label="What is it about" required>
        <input type="text" required minLength={3} maxLength={200} value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} placeholder="Booking.com calendar does not update" />
      </Field>
      <Field label="Tell us more" required>
        <textarea required maxLength={8000} rows={6} value={v.message} onChange={(e) => setV({ ...v, message: e.target.value })} placeholder="What happened, since when, what you already tried" />
      </Field>
      <Field label="How urgent">
        <select value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value })}>
          {Object.entries(PRIORITY_WORDS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      {error && (
        <p className="sheet-problem" role="alert">
          {error}
        </p>
      )}
      <div className="sheet-foot">
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send"}
        </Button>
      </div>
    </form>
  );
}
