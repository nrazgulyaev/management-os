"use client";

import { askConfirm } from "@/components/ui/ask";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";

type Result = { ok: true } | { ok: false; error: string };

export function useSave(onDone?: () => void) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const run = (call: () => Promise<Result>) =>
    start(async () => {
      setError(null);
      const res = await call().catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
      if (!res.ok) return setError(res.error);
      onDone?.();
      router.refresh();
    });
  return { busy, error, setError, run };
}

const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** Comes into view by itself: in a long form it would otherwise appear below the fold. */
export function Problem({ children }: { children: string | null }) {
  return children ? (
    <p role="alert" className="fin-problem" ref={intoView}>
      {children}
    </p>
  ) : null;
}

export function Row({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className="fin-row" data-wide={wide || undefined}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** Two or more answers side by side. An empty value means nobody has answered yet. */
export function Choice<T extends string>({ label, name, value, options, onChange }: { label: string; name: string; value: T | ""; options: Record<T, string>; onChange: (v: T) => void }) {
  const id = React.useId();
  return (
    <fieldset className="fin-choice">
      <legend>{label}</legend>
      <div>
        {(Object.keys(options) as T[]).map((k) => (
          <label key={k}>
            <input type="radio" name={`${name}${id}`} checked={value === k} onChange={() => onChange(k)} />
            {options[k]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A button that opens a form. `children` is remounted each time, so it starts from what is saved. */
export function FormButton<V extends object>({
  label,
  className = "btn btn-primary",
  title,
  description,
  submit,
  size = "md",
  initial,
  save,
  startOpen = false,
  children,
}: {
  label: React.ReactNode;
  className?: string;
  title: string;
  description?: string;
  submit: string;
  size?: "sm" | "md" | "lg";
  initial: V;
  save: (v: V) => Promise<Result>;
  /** Opened by a link that asks for the form. */
  startOpen?: boolean;
  children: (v: V, set: (part: Partial<V>) => void) => React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  // After the first paint: the server cannot draw a window over the page.
  React.useEffect(() => setOpen(startOpen), [startOpen]);
  const [v, setV] = React.useState(initial);
  const [dirty, setDirty] = React.useState(false);
  const { busy, error, setError, run } = useSave(() => setOpen(false));
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setV(initial);
          setDirty(false);
          setError(null);
          setOpen(true);
        }}
      >
        {label}
      </button>
      <Modal open={open} onOpenChange={setOpen} size={size} dirty={dirty}>
        <ModalHeader title={title} description={description} onClose={() => setOpen(false)} />
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => save(v));
          }}
        >
          <ModalBody>
            <div className="fin-form">
              {children(v, (part) => {
                setDirty(true);
                setV((old) => ({ ...old, ...part }));
              })}
            </div>
            <Problem>{error}</Problem>
          </ModalBody>
          <ModalFooter>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : submit}
            </button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}

/** One press, no form. Asks first when `sure` is given. */
export function ActButton({ label, busyLabel, className = "btn btn-ghost btn-sm", sure, done, act }: { label: string; busyLabel?: string; className?: string; sure?: string; done?: string; act: () => Promise<Result> }) {
  const [ready, setReady] = React.useState(false);
  const { busy, error, run } = useSave(() => setReady(true));
  return (
    <span className="fin-act">
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={async () => {
          if (!sure || (await askConfirm(sure, label))) run(act);
        }}
      >
        {busy ? (busyLabel ?? "Saving…") : label}
      </button>
      {done && ready && !busy && !error && <span role="status">{done}</span>}
      <Problem>{error}</Problem>
    </span>
  );
}
