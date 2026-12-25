"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import {
  createTemplateAction,
  type CreateTemplateFormState,
} from "@/lib/messaging/inbox-actions";

const inputCls =
  "w-full rounded-md border border-line-soft bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40";

/**
 * PROD-7 — the create form now reports validation/save errors and refreshes
 * the list on success (it used to clear itself and silently do nothing on an
 * invalid code, and the new row was missing from the first re-render).
 */
export function TemplateCreateForm() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [state, dispatch, pending] = useActionState<CreateTemplateFormState, FormData>(
    createTemplateAction,
    null,
  );
  useEffect(() => {
    if (state?.ok) {
      formRef.current?.reset();
      router.refresh();
    }
  }, [state, router]);

  return (
    <form
      ref={formRef}
      action={dispatch}
      className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-md border border-line-soft bg-surface p-3 text-sm"
      data-testid="messaging-template-create-form"
    >
      <Field label="Code">
        <input type="text" name="code" required placeholder="welcome_inquiry" className={inputCls} />
      </Field>
      <Field label="Name">
        <input type="text" name="name" required placeholder="Welcome inquiry" className={inputCls} />
      </Field>
      <Field label="Description" className="md:col-span-2">
        <input type="text" name="description" className={inputCls} />
      </Field>
      <Field label="Supported channels (comma-separated)">
        <input type="text" name="supportedChannels" required placeholder="whatsapp,email" className={inputCls} />
      </Field>
      <Field label="Variables (comma-separated)">
        <input type="text" name="variables" placeholder="guest_name,villa_name" className={inputCls} />
      </Field>
      <Field label="Text for each channel (JSON)" className="md:col-span-2">
        <textarea
          name="contentPerChannel"
          required
          rows={4}
          placeholder='{"whatsapp":"Hi {{guest_name}}, thanks for asking about {{villa_name}}!","email":"Hello {{guest_name}}…"}'
          className={inputCls + " font-mono"}
        />
      </Field>
      <Field label="WhatsApp template name (Meta-approved)">
        <input type="text" name="whatsappTemplateName" placeholder="welcome_inquiry_v1" className={inputCls} />
      </Field>
      <div className="md:col-span-2 flex items-center justify-end gap-3">
        {state && !state.ok && (
          <span role="alert" className="mr-auto text-xs text-danger" data-testid="messaging-template-create-error">
            {state.error}
          </span>
        )}
        {state?.ok && <span className="mr-auto text-xs text-ink-3">Template created.</span>}
        <button type="submit" className="btn btn-accent" disabled={pending}>
          <Plus className="w-4 h-4" strokeWidth={1.75} />
          {pending ? "Creating…" : "Create template"}
        </button>
      </div>
    </form>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 ${className ?? ""}`}>
      <span className="text-ink-secondary text-xs uppercase tracking-wide">{label}</span>
      {children}
    </label>
  );
}
