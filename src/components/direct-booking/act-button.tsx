"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { humanize } from "@/lib/display";
import { askConfirm, askText } from "@/components/ui/ask";

type Result = { ok: boolean; error?: string };

/** One button for one step. Asks first when the step needs an answer or cannot be taken back. */
export function ActButton<R extends Result>({
  action,
  values,
  label,
  look = "btn-secondary",
  confirm,
  ask,
  done,
}: {
  action: (prev: null, form: FormData) => Promise<R>;
  values: Record<string, string>;
  label: string;
  look?: "btn-primary" | "btn-secondary" | "btn-ghost";
  confirm?: { text: string; danger?: boolean };
  /** A text goes to the action under `name`. `min` 0: it may stay empty. */
  ask?: { text: string; name: string; label: string; min: number; danger?: boolean };
  done?: (res: R) => string;
}) {
  const router = useRouter();
  const [said, say] = React.useState<{ bad: boolean; text: string } | null>(null);
  const [busy, start] = React.useTransition();

  const press = async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries(values)) form.set(k, v);
    if (confirm && !(await askConfirm(confirm.text, label, { danger: confirm.danger }))) return;
    if (ask) {
      const answer = await askText(ask.text, { label: ask.label, min: ask.min, type: "note", confirmLabel: label, danger: ask.danger });
      if (answer === null) return;
      if (answer.trim()) form.set(ask.name, answer.trim());
    }
    say(null);
    start(async () => {
      const res = await action(null, form).catch(() => null);
      if (!res?.ok) return say({ bad: true, text: (res?.error && String(humanize(res.error))) || "That did not work. Reload the page and try again." });
      if (done) say({ bad: false, text: done(res) });
      router.refresh();
    });
  };

  return (
    <span className="act">
      <button type="button" className={`btn ${look}`} disabled={busy} onClick={press}>
        {busy ? "One moment…" : label}
      </button>
      {said && (
        <em role={said.bad ? "alert" : "status"} data-bad={said.bad || undefined}>
          {said.text}
        </em>
      )}
    </span>
  );
}
