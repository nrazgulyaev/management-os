"use client";

/**
 * Questions before an action, in our own window instead of the browser's.
 *
 *   if (!(await askConfirm("Archive this rule? It stops applying at once.", "Archive"))) return;
 *   const reason = await askText("Send this back?", { label: "Reason", min: 3 });
 *
 * The first sentence is the title, the rest is the explanation. `AskHost` is
 * mounted once in the root layout. The question lives in an external store so
 * it also opens from inside a form action, where state updates wait.
 */

import * as React from "react";
import { createPortal } from "react-dom";
import { popHost } from "./pop-host";

interface AskOptions {
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red button, for things that cannot be taken back or cut someone off. */
  danger?: boolean;
}

export interface AskTextOptions extends AskOptions {
  /** Label of the field. */
  label: string;
  value?: string;
  placeholder?: string;
  type?: "text" | "date" | "number" | "note";
  /** Fewest characters accepted. 0 means the field may stay empty. */
  min?: number;
}

interface Question extends AskOptions {
  key: number;
  title: string;
  body: string;
  field?: AskTextOptions;
  answer: (value: string | null) => void;
}

let current: Question | null = null;
let count = 0;
const listeners = new Set<() => void>();

function show(next: Question | null) {
  current = next;
  listeners.forEach((l) => l());
}

function ask(text: string, options: AskOptions, field?: AskTextOptions): Promise<string | null> {
  current?.answer(null);
  const cut = text.search(/[?.!]\s/);
  const title = cut < 0 ? text : text.slice(0, cut + 1);
  return new Promise((resolve) => {
    show({
      ...options,
      key: ++count,
      title: title.replace(/\.$/, ""),
      body: cut < 0 ? "" : text.slice(cut + 1).trim(),
      field,
      answer: (value) => {
        show(null);
        resolve(value);
      },
    });
  });
}

/** Yes or no. */
export async function askConfirm(text: string, confirmLabel = "Continue", options: Omit<AskOptions, "confirmLabel"> = {}): Promise<boolean> {
  return (await ask(text, { ...options, confirmLabel })) !== null;
}

/** One short answer. `null` means the person changed their mind. */
export function askText(text: string, field: AskTextOptions): Promise<string | null> {
  return ask(text, field, field);
}

/** For a form that posts on submit: asks first, then posts it. */
export function askBeforeSubmit(e: React.FormEvent<HTMLFormElement>, text: string, confirmLabel: string, options?: Omit<AskOptions, "confirmLabel">) {
  const form = e.currentTarget;
  if (form.dataset.sure === "yes") {
    delete form.dataset.sure;
    return;
  }
  e.preventDefault();
  void askConfirm(text, confirmLabel, options).then((yes) => {
    if (!yes) return;
    form.dataset.sure = "yes";
    form.requestSubmit();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function AskHost() {
  const question = React.useSyncExternalStore(subscribe, () => current, () => null);
  if (!question) return null;
  return createPortal(<AskWindow key={question.key} question={question} />, popHost() ?? document.body);
}

function AskWindow({ question }: { question: Question }) {
  const { title, body, field, danger, answer } = question;
  const ref = React.useRef<HTMLDialogElement>(null);
  const id = React.useId();
  const [value, setValue] = React.useState(field?.value ?? "");
  const [problem, setProblem] = React.useState<string | null>(null);

  React.useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    // Another window may be open underneath: keep its own "press outside" and
    // Escape handling from closing it together with this question.
    const hold = (e: Event) => e.stopPropagation();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      answer(null);
    };
    dialog.addEventListener("pointerdown", hold);
    dialog.addEventListener("focusin", hold);
    window.addEventListener("keydown", onKey, true);
    return () => {
      dialog.removeEventListener("pointerdown", hold);
      dialog.removeEventListener("focusin", hold);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [answer]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const text = value.trim();
    const min = field?.min ?? 1;
    if (field && text.length < min) {
      setProblem(min > 1 ? `Write at least ${min} characters.` : "This cannot be empty.");
      return;
    }
    answer(text);
  }

  const confirmLabel = question.confirmLabel ?? "Continue";
  const cancelLabel = question.cancelLabel ?? (/^cancel/i.test(confirmLabel) ? "Keep it" : "Cancel");
  const control = {
    id: `${id}-field`,
    value,
    placeholder: field?.placeholder,
    autoFocus: true,
    "aria-invalid": Boolean(problem),
    "aria-describedby": problem ? `${id}-problem` : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setValue(e.target.value);
      setProblem(null);
    },
  };

  return (
    <dialog
      ref={ref}
      className="modal sm confirm"
      aria-labelledby={`${id}-title`}
      aria-describedby={body ? `${id}-body` : undefined}
      onCancel={(e) => {
        e.preventDefault();
        answer(null);
      }}
      onClick={(e) => {
        if (e.target === ref.current) answer(null);
      }}
    >
      <form onSubmit={onSubmit} noValidate>
        <div className="modal-head">
          <div className="body">
            <h3 id={`${id}-title`}>{title}</h3>
            {body && (
              <p className="sub" id={`${id}-body`}>
                {body}
              </p>
            )}
          </div>
        </div>
        {field && (
          <div className="modal-body">
            <label className="field" htmlFor={`${id}-field`}>
              <span className="field-label">{field.label}</span>
              {field.type === "note" ? <textarea rows={3} {...control} /> : <input type={field.type === "date" ? "date" : "text"} inputMode={field.type === "number" ? "decimal" : undefined} {...control} />}
              {problem && (
                <span className="field-error" role="alert" id={`${id}-problem`}>
                  {problem}
                </span>
              )}
            </label>
          </div>
        )}
        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" autoFocus={!field && danger} onClick={() => answer(null)}>
            {cancelLabel}
          </button>
          <button type="submit" className={`btn ${danger ? "btn-danger" : "btn-primary"}`} autoFocus={!field && !danger}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
