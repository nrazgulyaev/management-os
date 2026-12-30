"use client";

import * as React from "react";
import { FormShell } from "@/components/admin/form-shell";

export interface SheetProps {
  onSuccess?: () => void;
  onCancel?: () => void;
}
type Result = { ok: boolean; error?: string };

/** The frame of every form of this section: the problem on top, two buttons below. */
export function Sheet<R extends Result>({
  action,
  values = {},
  save,
  onDone,
  onCancel,
  children,
}: {
  action: (prev: null, form: FormData) => Promise<R>;
  values?: Record<string, string>;
  save: string;
  onDone: (res: R) => void;
  onCancel?: () => void;
  children: React.ReactNode;
}) {
  const [busy, start] = React.useTransition();
  const [problem, setProblem] = React.useState<string | null>(null);
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    for (const [k, v] of Object.entries(values)) form.set(k, v);
    setProblem(null);
    start(async () => {
      const res = await action(null, form).catch(() => null);
      if (!res?.ok) return setProblem(res?.error ?? "That did not work. Try again.");
      onDone(res);
    });
  };
  return (
    <form onSubmit={submit} className="svc-form">
      <FormShell
        footer={
          <>
            {onCancel && (
              <button type="button" className="btn btn-secondary" onClick={onCancel}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : save}
            </button>
          </>
        }
      >
        {children}
        {problem && (
          <p role="alert" className="sheet-note sheet-problem">
            {problem}
          </p>
        )}
      </FormShell>
    </form>
  );
}
